import { describe, expect, it, vi, afterAll, afterEach, beforeAll } from 'vitest';
import Fastify from 'fastify';
import websocketPlugin from '@fastify/websocket';
import WebSocket from 'ws';
import jwt from 'jsonwebtoken';
import { registerStream } from './stream.js';
import type { StreamOptions } from './stream.js';
import type { LlmProvider } from './pipeline.js';
import type {
  SttEvent,
  SttEventHandler,
  SttEventKind,
  SttProvider,
  TranslationEvent,
  TranslationEventHandler,
  TranslationEventKind,
  TranslationProvider,
} from '@interviewia/providers';
import { readFile } from 'node:fs/promises';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createConsentRecord } from './lgpd.js';

// Gate de consentimento (Etapa 2 do piloto): POST /v1/session e a conexão
// WS exigem aceite válido de captura de áudio. Os testes deste arquivo
// concedem o aceite para o usuário de teste, num sidecar temporário —
// sem tocar no consent.json do repo.
delete process.env.DATABASE_URL;
const consentDir = mkdtempSync(join(tmpdir(), 'interviewia-stream-consent-'));
process.env.CONSENT_DATA_FILE = join(consentDir, 'consent.json');
// Etapa 5 — /v1/session valida limites de plano (billing): o Store e o
// sidecar de billing também vão para um diretório temporário, para os
// testes não lerem nem escreverem ./data/ do repo.
const dataDir = mkdtempSync(join(tmpdir(), 'interviewia-stream-data-'));
process.env.DATA_FILE = join(dataDir, 'local.json');
process.env.BILLING_DATA_FILE = join(dataDir, 'billing.json');

beforeAll(async () => {
  await createConsentRecord('test-user-stream', {});
});

afterAll(() => {
  rmSync(consentDir, { recursive: true, force: true });
  rmSync(dataDir, { recursive: true, force: true });
});

const FIXTURE_PATH = join(__dirname, '..', '..', '..', 'packages', 'providers', 'fixtures', 'test-audio.wav');

function pcm16Chunks(wavBuffer: Buffer, chunkSizeSamples: number): Buffer[] {
  const dataStart = 44;
  const data = wavBuffer.subarray(dataStart);
  const int16 = new Int16Array(data.buffer, data.byteOffset, Math.floor(data.length / 2));
  const chunks: Buffer[] = [];
  for (let i = 0; i < int16.length; i += chunkSizeSamples) {
    const slice = int16.subarray(i, i + chunkSizeSamples);
    const buf = Buffer.from(slice.buffer, slice.byteOffset, slice.byteLength);
    chunks.push(buf);
  }
  return chunks;
}

describe('WebSocket /v1/stream (integração com FakeSttProvider)', () => {
  let app: any;
  let wsUrl: string;
  let sessionToken: string;

  beforeAll(async () => {
    process.env.JWT_SECRET = '01234567890123456789012345678901'; // 32 chars
    app = Fastify({ logger: false });
    await app.register(websocketPlugin);
    registerStream(app);
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address() as { port: number };
    wsUrl = `ws://127.0.0.1:${address.port}/v1/stream`;

    const accessToken = jwt.sign({ sub: 'test-user-stream' }, process.env.JWT_SECRET as string, { expiresIn: '15m' });
    const res = await app.inject({
      method: 'POST',
      url: '/v1/session',
      headers: { authorization: `Bearer ${accessToken}` },
      body: {},
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { token: string; expires_in: number };
    sessionToken = body.token;
    expect(typeof sessionToken).toBe('string');
    expect(body.expires_in).toBe(300);
  });

  afterAll(async () => {
    await app.close();
  });

  it('envia .wav e recebe transcrições partial e final', async () => {
    const wavBuffer = await readFile(FIXTURE_PATH);
    const chunks = pcm16Chunks(wavBuffer, 1600);

    const ws = new WebSocket(`${wsUrl}?token=${sessionToken}`);

    const received: Array<{ type: string; text?: string; lang?: string; original?: string; translated?: string; sttLatency_ms?: number; translationLatency_ms?: number; totalLatency_ms?: number }> = [];
    let audioReady = false;

    await new Promise<void>((resolve, reject) => {
      ws.on('open', () => resolve());
      ws.on('error', reject);
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'audio_ready') audioReady = true;
        if (msg.type === 'partial' || msg.type === 'final' || msg.type === 'translated') {
          received.push({
            type: msg.type,
            text: msg.text,
            lang: msg.lang,
            original: msg.original,
            translated: msg.translated,
            sttLatency_ms: msg.sttLatency_ms,
            translationLatency_ms: msg.translationLatency_ms,
            totalLatency_ms: msg.totalLatency_ms,
          });
        }
      });
    });

    await new Promise((r) => setTimeout(r, 200));
    expect(audioReady).toBe(true);

    for (const chunk of chunks) {
      ws.send(chunk);
      await new Promise((r) => setTimeout(r, 50));
    }

    await new Promise((r) => setTimeout(r, 800));

    ws.close();

    const finals = received.filter((m) => m.type === 'final');
    expect(finals.length).toBeGreaterThan(0);
    expect(finals.every((m) => typeof m.text === 'string' && m.text.length > 0)).toBe(true);
    expect(finals.every((m) => m.lang === 'pt-BR')).toBe(true);

    const translated = received.filter((m) => m.type === 'translated');
    expect(translated.length).toBeGreaterThan(0);
    expect(translated.every((m) => typeof m.translated === 'string' && m.translated.length > 0)).toBe(true);
    expect(translated.every((m) => typeof m.original === 'string' && m.original.length > 0)).toBe(true);
    expect(translated.every((m) => typeof m.sttLatency_ms === 'number' && m.sttLatency_ms >= 0)).toBe(true);
    expect(translated.every((m) => typeof m.translationLatency_ms === 'number' && m.translationLatency_ms >= 0)).toBe(true);
    expect(translated.every((m) => typeof m.totalLatency_ms === 'number' && m.totalLatency_ms >= 0)).toBe(true);
  });

  it('rejeita /v1/session sem autenticação (Fase 1: sessão vinculada ao usuário)', async () => {
    const res = await app.inject({ method: 'POST', url: '/v1/session', body: {} });
    expect(res.statusCode).toBe(401);
  });

  it('rejeita conexão sem token', async () => {
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      ws.on('error', reject);
      ws.on('close', (code) => {
        expect(code).toBe(1008);
        resolve();
      });
      ws.on('open', () => {
        ws.close(1008, 'Client closing after unexpected open');
      });
    });
  });

  it('rejeita token inválido', async () => {
    const ws = new WebSocket(`${wsUrl}?token=invalid-token`);
    await new Promise<void>((resolve, reject) => {
      ws.on('error', reject);
      ws.on('close', (code) => {
        expect(code).toBe(1008);
        resolve();
      });
      ws.on('open', () => {
        ws.close(1008, 'Client closing after unexpected open');
      });
    });
  });
});

// --- Fase 2: provider efetivo, speaker e erro sem derrubar a sessão ---

const JWT_SECRET_TEST = '01234567890123456789012345678901';

// Recursos criados pelos testes abaixo; fechados no afterEach.
const openedApps: any[] = [];
const openedSockets: WebSocket[] = [];

afterEach(async () => {
  for (const ws of openedSockets.splice(0)) {
    try {
      ws.close();
    } catch {}
  }
  await new Promise((r) => setTimeout(r, 50));
  for (const app of openedApps.splice(0)) {
    try {
      await app.close();
    } catch {}
  }
});

const waitFor = async (cond: () => boolean, timeoutMs = 3000): Promise<void> => {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error('timeout esperando condição do teste');
    await new Promise((r) => setTimeout(r, 25));
  }
};

async function issueSessionToken(app: any): Promise<string> {
  process.env.JWT_SECRET = JWT_SECRET_TEST;
  const accessToken = jwt.sign({ sub: 'test-user-stream' }, JWT_SECRET_TEST, { expiresIn: '15m' });
  const res = await app.inject({
    method: 'POST',
    url: '/v1/session',
    headers: { authorization: `Bearer ${accessToken}` },
    body: {},
  });
  expect(res.statusCode).toBe(200);
  return (res.json() as { token: string }).token;
}

async function buildStreamApp(options: StreamOptions = {}): Promise<{ app: any; wsUrl: string }> {
  process.env.JWT_SECRET = JWT_SECRET_TEST;
  const app = Fastify({ logger: false });
  await app.register(websocketPlugin);
  registerStream(app, options);
  await app.listen({ port: 0, host: '127.0.0.1' });
  openedApps.push(app);
  const address = app.server.address() as { port: number };
  return { app, wsUrl: `ws://127.0.0.1:${address.port}/v1/stream` };
}

async function openStreamSocket(
  app: any,
  wsUrl: string,
): Promise<{ ws: WebSocket; events: Array<Record<string, any>> }> {
  const token = await issueSessionToken(app);
  const ws = new WebSocket(`${wsUrl}?token=${token}`);
  openedSockets.push(ws);
  const events: Array<Record<string, any>> = [];
  ws.on('message', (raw) => {
    events.push(JSON.parse(raw.toString()));
  });
  await new Promise<void>((resolve, reject) => {
    ws.on('open', () => resolve());
    ws.on('error', reject);
  });
  await waitFor(() => events.some((e) => e.type === 'audio_ready'));
  return { ws, events };
}

// Provider STT mockado: emite partial/final com speaker e confidence.
// O cast `as unknown as SttEvent` é temporário: os campos speaker/
// confidence/speakers ainda estão sendo adicionados ao contrato de eventos
// STT pelo agente de provedores; quando chegarem, o cast sai.
class MockSttProvider implements SttProvider {
  private handlers = new Map<SttEventKind, SttEventHandler[]>();
  startShouldFail = false;

  async start(): Promise<void> {
    if (this.startShouldFail) throw new Error('mock start failed');
  }

  sendAudio(): void {
    this.emitEvent('partial', {
      type: 'partial',
      text: 'olá mundo',
      speaker: 1,
      confidence: 0.9,
    } as unknown as SttEvent);
    queueMicrotask(() => {
      this.emitEvent('final', {
        type: 'final',
        text: 'olá mundo',
        isFinal: true,
        language: 'pt-BR',
        speaker: 1,
        confidence: 0.92,
        speakers: [1],
      } as unknown as SttEvent);
    });
  }

  async stop(): Promise<void> {}

  on(kind: SttEventKind, handler: SttEventHandler): void {
    const list = this.handlers.get(kind) ?? [];
    list.push(handler);
    this.handlers.set(kind, list);
  }

  off(kind: SttEventKind, handler: SttEventHandler): void {
    const list = this.handlers.get(kind) ?? [];
    this.handlers.set(
      kind,
      list.filter((h) => h !== handler),
    );
  }

  private emitEvent(kind: SttEventKind, event: SttEvent): void {
    for (const h of this.handlers.get(kind) ?? []) h(event);
  }

  emitRuntimeError(): void {
    this.emitEvent('error', {
      type: 'error',
      error: { message: 'mock runtime error', code: 'MOCK_ERROR' },
    });
  }
}

class MockTranslationProvider implements TranslationProvider {
  private handlers = new Map<TranslationEventKind, TranslationEventHandler[]>();
  startShouldFail = false;

  async start(): Promise<void> {
    if (this.startShouldFail) throw new Error('mock translation start failed');
  }

  sendText(): void {
    queueMicrotask(() => {
      this.emitEvent('final', { type: 'final', text: 'hello world' });
    });
  }

  async stop(): Promise<void> {}

  on(kind: TranslationEventKind, handler: TranslationEventHandler): void {
    const list = this.handlers.get(kind) ?? [];
    list.push(handler);
    this.handlers.set(kind, list);
  }

  off(kind: TranslationEventKind, handler: TranslationEventHandler): void {
    const list = this.handlers.get(kind) ?? [];
    this.handlers.set(
      kind,
      list.filter((h) => h !== handler),
    );
  }

  private emitEvent(kind: TranslationEventKind, event: TranslationEvent): void {
    for (const h of this.handlers.get(kind) ?? []) h(event);
  }
}

async function buildMockedStreamApp(opts: {
  sttStartShouldFail?: boolean;
  translatorStartShouldFail?: boolean;
  llmAnswer?: (text: string, context: string) => Promise<string>;
} = {}): Promise<{
  app: any;
  wsUrl: string;
  mockStt: MockSttProvider;
  mockTranslator: MockTranslationProvider;
  mockLlmAnswer: ReturnType<typeof vi.fn>;
}> {
  const mockStt = new MockSttProvider();
  const mockTranslator = new MockTranslationProvider();
  mockStt.startShouldFail = opts.sttStartShouldFail ?? false;
  mockTranslator.startShouldFail = opts.translatorStartShouldFail ?? false;
  const mockLlmAnswer = vi.fn(
    opts.llmAnswer ?? (async (text: string) => `Sugestão para: ${text}`),
  );
  const mockLlm = {
    translate: async (text: string) => text,
    answer: mockLlmAnswer,
  } as unknown as LlmProvider;
  const { app, wsUrl } = await buildStreamApp({
    createSttProvider: () => mockStt,
    createTranslationProvider: () => mockTranslator,
    createLlmProvider: () => mockLlm,
  });
  return { app, wsUrl, mockStt, mockTranslator, mockLlmAnswer };
}

const audioChunk = () => Buffer.from(new Int16Array(1600).buffer);

describe('WebSocket /v1/stream — audio_ready com provider efetivo (fallback sem chaves)', () => {
  it('sem chaves, audio_ready informa fake/demo e diarização desligada', async () => {
    const saved = {
      DEEPGRAM_API_KEY: process.env.DEEPGRAM_API_KEY,
      WHISPER_URL: process.env.WHISPER_URL,
      ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
    };
    delete process.env.DEEPGRAM_API_KEY;
    delete process.env.WHISPER_URL;
    delete process.env.ANTHROPIC_API_KEY;
    try {
      const { app, wsUrl } = await buildStreamApp();
      const { ws, events } = await openStreamSocket(app, wsUrl);
      const ready = events.find((e) => e.type === 'audio_ready');
      expect(ready?.sample_rate).toBe(16000);
      expect(ready?.provider).toEqual({
        stt: 'fake',
        translation: 'demo',
        diarization: false,
        demo: true,
      });
      ws.close();
    } finally {
      if (saved.DEEPGRAM_API_KEY !== undefined) process.env.DEEPGRAM_API_KEY = saved.DEEPGRAM_API_KEY;
      if (saved.WHISPER_URL !== undefined) process.env.WHISPER_URL = saved.WHISPER_URL;
      if (saved.ANTHROPIC_API_KEY !== undefined) process.env.ANTHROPIC_API_KEY = saved.ANTHROPIC_API_KEY;
    }
  });
});

describe('WebSocket /v1/stream — speaker propagado (provider mockado)', () => {
  it('partial/final/translated carregam speaker e confidence; total = stt + translation', async () => {
    const { app, wsUrl } = await buildMockedStreamApp();
    const { ws, events } = await openStreamSocket(app, wsUrl);
    ws.send(audioChunk());
    await waitFor(() => events.some((e) => e.type === 'final'));
    await waitFor(() => events.some((e) => e.type === 'translated'));

    const partial = events.find((e) => e.type === 'partial');
    expect(partial?.text).toBe('olá mundo');
    expect(partial?.speaker).toBe(1);

    const final = events.find((e) => e.type === 'final');
    expect(final?.text).toBe('olá mundo');
    expect(final?.speaker).toBe(1);
    expect(final?.confidence).toBe(0.92);
    expect(final?.speakers).toEqual([1]);
    expect(typeof final?.sttLatency_ms).toBe('number');
    expect(final?.sttLatency_ms).toBeGreaterThanOrEqual(0);

    const translated = events.find((e) => e.type === 'translated');
    expect(translated?.original).toBe('olá mundo');
    expect(translated?.translated).toBe('hello world');
    expect(translated?.speaker).toBe(1);
    expect(translated?.confidence).toBe(0.92);
    expect(translated?.totalLatency_ms).toBe(
      (translated?.sttLatency_ms ?? 0) + (translated?.translationLatency_ms ?? 0),
    );
    ws.close();
  });
});

describe('WebSocket /v1/stream — erro de provider sem derrubar a sessão', () => {  it('erro de start do STT emite STT_START_FAILED e a sessão continua aberta', async () => {
    const { app, wsUrl } = await buildMockedStreamApp({ sttStartShouldFail: true });
    const { ws, events } = await openStreamSocket(app, wsUrl);
    await waitFor(() =>
      events.some((e) => e.type === 'error' && e.code === 'STT_START_FAILED'),
    );
    expect(ws.readyState).toBe(WebSocket.OPEN);
    const closed = new Promise<number>((resolve) => {
      ws.on('close', (code) => resolve(code));
    });
    ws.send(JSON.stringify({ type: 'stop' }));
    expect(await closed).toBe(1000);
  });

  it('erro de start do tradutor emite TRANSLATION_START_FAILED e a transcrição continua', async () => {
    const { app, wsUrl } = await buildMockedStreamApp({ translatorStartShouldFail: true });
    const { ws, events } = await openStreamSocket(app, wsUrl);
    await waitFor(() =>
      events.some((e) => e.type === 'error' && e.code === 'TRANSLATION_START_FAILED'),
    );
    ws.send(audioChunk());
    await waitFor(() => events.some((e) => e.type === 'final'));
    expect(ws.readyState).toBe(WebSocket.OPEN);
    ws.close();
  });

  it('erro do STT em tempo de execução emite STT_PROVIDER_ERROR e o próximo turno funciona', async () => {
    const { app, wsUrl, mockStt } = await buildMockedStreamApp();
    const { ws, events } = await openStreamSocket(app, wsUrl);
    ws.send(audioChunk());
    await waitFor(() => events.some((e) => e.type === 'final'));
    mockStt.emitRuntimeError();
    await waitFor(() =>
      events.some((e) => e.type === 'error' && e.code === 'STT_PROVIDER_ERROR'),
    );
    const finalsBefore = events.filter((e) => e.type === 'final').length;
    ws.send(audioChunk());
    await waitFor(() => events.filter((e) => e.type === 'final').length > finalsBefore);
    expect(ws.readyState).toBe(WebSocket.OPEN);
    ws.close();
  });
});

// --- Fase 4: evento 'answer' no /v1/stream (mesmo formato do console web) ---

describe('WebSocket /v1/stream — evento answer (providers mockados)', () => {
  it('cliente recebe answer após translated, com id, latency_ms e speaker', async () => {
    const { app, wsUrl, mockLlmAnswer } = await buildMockedStreamApp();
    const { ws, events } = await openStreamSocket(app, wsUrl);
    ws.send(JSON.stringify({ type: 'configure', context: 'CV: Node.js há 5 anos', mode: 'assist' }));
    ws.send(audioChunk());
    await waitFor(() => events.some((e) => e.type === 'translated'));
    await waitFor(() => events.some((e) => e.type === 'answer'));

    const translatedIdx = events.findIndex((e) => e.type === 'translated');
    const answer = events.find((e) => e.type === 'answer');
    const answerIdx = events.findIndex((e) => e.type === 'answer');
    expect(answerIdx).toBeGreaterThan(translatedIdx);
    expect(answer?.text).toBe('Sugestão para: olá mundo');
    expect(answer?.id).toBe(1);
    expect(typeof answer?.latency_ms).toBe('number');
    expect(answer?.latency_ms).toBeGreaterThanOrEqual(0);
    expect(answer?.speaker).toBe(1);
    // A sugestão usa o texto original e o contexto enviado no configure.
    expect(mockLlmAnswer).toHaveBeenCalledWith('olá mundo', 'CV: Node.js há 5 anos', { caution: 'strict' });
    // Etapa 4 — 'olá mundo' não tem cobertura no CV: sem fonte, a
    // resposta sai marcada como não verificada, em cautela strict.
    expect(answer?.coverage).toBe('none');
    expect(answer?.verified).toBe(false);
    expect(answer?.sources).toEqual([]);
    expect(answer?.caution).toBe('strict');
    ws.close();
  });

  it('uma resposta por turno, com ids crescentes, sem duplicar', async () => {
    const { app, wsUrl } = await buildMockedStreamApp();
    const { ws, events } = await openStreamSocket(app, wsUrl);
    ws.send(audioChunk());
    await waitFor(() => events.filter((e) => e.type === 'answer').length >= 1);
    ws.send(audioChunk());
    await waitFor(() => events.filter((e) => e.type === 'answer').length >= 2);
    const answers = events.filter((e) => e.type === 'answer');
    expect(answers).toHaveLength(2);
    expect(answers.map((a) => a.id)).toEqual([1, 2]);
    expect(answers.every((a) => a.text === 'Sugestão para: olá mundo')).toBe(true);
    ws.close();
  });

  it('modo translate não gera sugestão (só tradução)', async () => {
    const { app, wsUrl, mockLlmAnswer } = await buildMockedStreamApp();
    const { ws, events } = await openStreamSocket(app, wsUrl);
    ws.send(JSON.stringify({ type: 'configure', mode: 'translate' }));
    ws.send(audioChunk());
    await waitFor(() => events.some((e) => e.type === 'translated'));
    await new Promise((r) => setTimeout(r, 300));
    expect(events.some((e) => e.type === 'answer')).toBe(false);
    expect(mockLlmAnswer).not.toHaveBeenCalled();
    ws.close();
  });

  it('falha do LLM emite ANSWER_FAILED e a sessão continua aberta', async () => {
    const { app, wsUrl } = await buildMockedStreamApp({
      llmAnswer: async () => {
        throw new Error('LLM indisponível');
      },
    });
    const { ws, events } = await openStreamSocket(app, wsUrl);
    ws.send(audioChunk());
    await waitFor(() =>
      events.some((e) => e.type === 'error' && e.code === 'ANSWER_FAILED'),
    );
    expect(ws.readyState).toBe(WebSocket.OPEN);
    expect(events.some((e) => e.type === 'translated')).toBe(true);
    expect(events.some((e) => e.type === 'answer')).toBe(false);
    const closed = new Promise<number>((resolve) => {
      ws.on('close', (code) => resolve(code));
    });
    ws.send(JSON.stringify({ type: 'stop' }));
    expect(await closed).toBe(1000);
  });
});
