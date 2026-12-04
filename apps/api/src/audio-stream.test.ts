import { describe, expect, it, afterAll, afterEach, beforeAll, vi } from 'vitest';
import Fastify from 'fastify';
import type { FastifyInstance } from 'fastify';
import websocketPlugin from '@fastify/websocket';
import WebSocket from 'ws';
import jwt from 'jsonwebtoken';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { registerAudioStream } from './audio-stream.js';
import { ProviderError } from './provider-errors.js';
import type { LlmProvider } from './pipeline.js';
import { createConsentRecord } from './lgpd.js';
// Etapa 5 — limites de plano: semear minutos de áudio no contador para os
// testes de bloqueio (o produtor real é o fechamento da sessão de áudio).
import { recordUsage } from './billing.js';

// Gate de consentimento (Etapa 2 do piloto): POST /v1/audio-ticket e a
// conexão WS exigem aceite válido de captura de áudio. Os testes deste
// arquivo concedem o aceite para o usuário de teste, num sidecar
// temporário — sem tocar no consent.json do repo.
delete process.env.DATABASE_URL;
const consentDir = mkdtempSync(path.join(tmpdir(), 'interviewia-audio-consent-'));
process.env.CONSENT_DATA_FILE = path.join(consentDir, 'consent.json');
// Etapa 5 — /v1/audio-ticket valida limites de plano (billing): o Store
// e o sidecar de billing também vão para um diretório temporário, para
// os testes não lerem nem escreverem ./data/ do repo.
const dataDir = mkdtempSync(path.join(tmpdir(), 'interviewia-audio-data-'));
process.env.DATA_FILE = path.join(dataDir, 'local.json');
process.env.BILLING_DATA_FILE = path.join(dataDir, 'billing.json');

beforeAll(async () => {
  await createConsentRecord('test-user-audio', {});
});

afterAll(() => {
  rmSync(consentDir, { recursive: true, force: true });
  rmSync(dataDir, { recursive: true, force: true });
});

const JWT_SECRET_TEST = '01234567890123456789012345678901';
const DEEPGRAM_KEY_TEST = 'test-deepgram-key';

// Upstream Deepgram mockado: um WebSocket falso controlado pelo teste, sem rede.
class FakeUpstream extends EventEmitter {
  readyState: number = WebSocket.CONNECTING;
  bufferedAmount = 0;
  sent: Array<{ data: unknown; options?: unknown }> = [];

  send(data: unknown, options?: unknown): void {
    this.sent.push({ data, options });
  }

  open(): void {
    this.readyState = WebSocket.OPEN;
    this.emit('open');
  }

  close(code = 1000): void {
    this.readyState = WebSocket.CLOSED;
    this.emit('close', code);
  }

  terminate(): void {
    this.readyState = WebSocket.CLOSED;
    this.emit('close', 1006);
  }

  failHandshake(statusCode: number): void {
    this.emit('unexpected-response', null, { statusCode, resume() {} });
  }

  results(payload: Record<string, unknown>): void {
    this.emit('message', JSON.stringify(payload));
  }
}

function buildMockConnect(created: FakeUpstream[]) {
  return (_url: string, _options: WebSocket.ClientOptions): WebSocket => {
    const ws = new FakeUpstream();
    created.push(ws);
    return ws as unknown as WebSocket;
  };
}

function buildMockLlm(): { translate: any; answer: any } {
  return {
    translate: vi.fn(async (text: string, _lang: string) => `PT ${text}`),
    answer: vi.fn(async (text: string, _context: string) => `Resposta para: ${text}`),
  };
}

const waitFor = async (cond: () => boolean, timeoutMs = 3000): Promise<void> => {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error('timeout esperando condição do teste');
    await new Promise((r) => setTimeout(r, 25));
  }
};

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

async function buildAudioApp(llm: LlmProvider, connect: (url: string, options: WebSocket.ClientOptions) => WebSocket) {
  const app = Fastify({ logger: false });
  await app.register(websocketPlugin);
  registerAudioStream(app, { provider: llm, connect });
  await app.listen({ port: 0, host: '127.0.0.1' });
  openedApps.push(app);
  const address = app.server.address() as { port: number };
  return { app, wsUrl: `ws://127.0.0.1:${address.port}/v1/audio-stream` };
}

async function issueAudioTicket(app: any): Promise<string> {
  const accessToken = jwt.sign({ sub: 'test-user-audio' }, JWT_SECRET_TEST, { expiresIn: '15m' });
  const res = await app.inject({
    method: 'POST',
    url: '/v1/audio-ticket',
    headers: { authorization: `Bearer ${accessToken}` },
    payload: { source_lang: 'multi' },
  });
  expect(res.statusCode).toBe(200);
  return (res.json() as { ticket: string }).ticket;
}

async function openAudioSocket(
  app: any,
  wsUrl: string,
  upstreams: FakeUpstream[],
): Promise<{ ws: WebSocket; events: Array<Record<string, any>> }> {
  const ticket = await issueAudioTicket(app);
  const ws = new WebSocket(`${wsUrl}?ticket=${ticket}`);
  openedSockets.push(ws);
  const events: Array<Record<string, any>> = [];
  ws.on('message', (raw) => {
    events.push(JSON.parse(raw.toString()));
  });
  await new Promise<void>((resolve, reject) => {
    ws.on('open', () => resolve());
    ws.on('error', reject);
  });
  await waitFor(() => upstreams.length >= 1);
  upstreams[0].open();
  await waitFor(() => events.some((e) => e.type === 'audio_ready'));
  ws.send(JSON.stringify({ type: 'configure', target_lang: 'pt-BR', mode: 'assist' }));
  await waitFor(() => events.some((e) => e.type === 'configured'));
  return { ws, events };
}

function resultsMessage(text: string, opts: { speechFinal?: boolean; speakers?: number[] } = {}) {
  return {
    type: 'Results',
    is_final: true,
    speech_final: opts.speechFinal ?? false,
    channel: {
      alternatives: [
        {
          transcript: text,
          words: (opts.speakers ?? [0]).map((speaker) => ({ speaker })),
        },
      ],
    },
  };
}

describe('WebSocket /v1/audio-stream (upstream Deepgram mockado)', () => {
  let savedDeepgramKey: string | undefined;

  beforeAll(() => {
    process.env.JWT_SECRET = JWT_SECRET_TEST;
    savedDeepgramKey = process.env.DEEPGRAM_API_KEY;
    process.env.DEEPGRAM_API_KEY = DEEPGRAM_KEY_TEST;
  });

  afterAll(() => {
    if (savedDeepgramKey !== undefined) process.env.DEEPGRAM_API_KEY = savedDeepgramKey;
    else delete process.env.DEEPGRAM_API_KEY;
  });

  it('ticket sem DEEPGRAM_API_KEY retorna 503 indicando o modo demo em /v1/stream', async () => {
    delete process.env.DEEPGRAM_API_KEY;
    try {
      const app = Fastify({ logger: false });
      await app.register(websocketPlugin);
      registerAudioStream(app, { provider: buildMockLlm() as unknown as LlmProvider });
      const accessToken = jwt.sign({ sub: 'test-user-audio' }, JWT_SECRET_TEST, {
        expiresIn: '15m',
      });
      const res = await app.inject({
        method: 'POST',
        url: '/v1/audio-ticket',
        headers: { authorization: `Bearer ${accessToken}` },
        payload: {},
      });
      expect(res.statusCode).toBe(503);
      const body = res.json() as Record<string, unknown>;
      expect(body.error).toBe('DEEPGRAM_NOT_CONFIGURED');
      expect(String(body.message)).toContain('/v1/stream');
      expect(body.demo_stream).toBe('/v1/stream');
      await app.close();
    } finally {
      process.env.DEEPGRAM_API_KEY = DEEPGRAM_KEY_TEST;
    }
  });

  it('transcript/translation/answer incluem o speaker dominante da utterance', async () => {
    const llm = buildMockLlm();
    const upstreams: FakeUpstream[] = [];
    const { app, wsUrl } = await buildAudioApp(
      llm as unknown as LlmProvider,
      buildMockConnect(upstreams),
    );
    const { ws, events } = await openAudioSocket(app, wsUrl, upstreams);
    upstreams[0].results(
      resultsMessage('olá, tudo bem?', { speechFinal: true, speakers: [0, 0, 1] }),
    );
    await waitFor(() => events.some((e) => e.type === 'translation'));
    await waitFor(() => events.some((e) => e.type === 'answer'));

    const transcript = events.find((e) => e.type === 'transcript');
    expect(transcript?.text).toBe('olá, tudo bem?');
    expect(transcript?.speaker).toBe(0);
    expect(transcript?.speakers).toEqual([0, 1]);

    const translation = events.find((e) => e.type === 'translation');
    expect(translation?.text).toBe('PT olá, tudo bem?');
    expect(translation?.speaker).toBe(0);

    const answer = events.find((e) => e.type === 'answer');
    expect(answer?.text).toBe('Resposta para: olá, tudo bem?');
    expect(answer?.speaker).toBe(0);
    ws.close();
  });

  it('reconecta após queda transitória (backoff 1s) e bufferiza o áudio do intervalo', async () => {
    const llm = buildMockLlm();
    const upstreams: FakeUpstream[] = [];
    const { app, wsUrl } = await buildAudioApp(
      llm as unknown as LlmProvider,
      buildMockConnect(upstreams),
    );
    const { ws, events } = await openAudioSocket(app, wsUrl, upstreams);

    upstreams[0].emit('error', new Error('boom'));
    upstreams[0].close(1006);
    await waitFor(() => events.some((e) => e.type === 'reconnecting'));
    const reconnecting = events.find((e) => e.type === 'reconnecting');
    expect(reconnecting?.attempt).toBe(1);
    expect(reconnecting?.retry_in_ms).toBe(1000);
    expect(events.some((e) => e.type === 'error')).toBe(false);

    // Áudio durante a reconexão não derruba a sessão: é bufferizado.
    const chunk = Buffer.from(new Int16Array(160).buffer);
    ws.send(chunk);
    expect(ws.readyState).toBe(WebSocket.OPEN);

    await waitFor(() => upstreams.length >= 2, 5000);
    upstreams[1].open();
    await waitFor(() => events.filter((e) => e.type === 'audio_ready').length >= 2, 5000);
    const resumed = events.filter((e) => e.type === 'audio_ready')[1];
    expect(resumed?.resumed).toBe(true);
    expect(
      upstreams[1].sent.some(
        (s) => Buffer.isBuffer(s.data) && (s.data as Buffer).equals(chunk),
      ),
    ).toBe(true);
    ws.close();
  });

  it('não retenta 401 (falha fatal imediata, sem nova tentativa)', async () => {
    const llm = buildMockLlm();
    const upstreams: FakeUpstream[] = [];
    const { app, wsUrl } = await buildAudioApp(
      llm as unknown as LlmProvider,
      buildMockConnect(upstreams),
    );
    const ticket = await issueAudioTicket(app);
    const ws = new WebSocket(`${wsUrl}?ticket=${ticket}`);
    openedSockets.push(ws);
    const events: Array<Record<string, any>> = [];
    ws.on('message', (raw) => {
      events.push(JSON.parse(raw.toString()));
    });
    const closed = new Promise<number>((resolve) => {
      ws.on('close', (code) => resolve(code));
    });
    await new Promise<void>((resolve, reject) => {
      ws.on('open', () => resolve());
      ws.on('error', reject);
    });
    await waitFor(() => upstreams.length >= 1);
    upstreams[0].failHandshake(401);
    expect(await Promise.race([
      closed,
      new Promise<number>((_resolve, reject) =>
        setTimeout(() => reject(new Error('cliente não fechou')), 3000),
      ),
    ])).toBe(1011);
    expect(events.find((e) => e.type === 'error')?.code).toBe('STT_AUTH_FAILED');
    expect(upstreams.length).toBe(1);
  });

  it('erro transitório de tradução não desabilita o turno (retry no próximo turno)', async () => {
    const llm = buildMockLlm();
    llm.translate.mockRejectedValueOnce(
      new ProviderError('TRANSLATION_FAILED', 'falha transitória', false),
    );
    const upstreams: FakeUpstream[] = [];
    const { app, wsUrl } = await buildAudioApp(
      llm as unknown as LlmProvider,
      buildMockConnect(upstreams),
    );
    const { ws, events } = await openAudioSocket(app, wsUrl, upstreams);
    upstreams[0].results(resultsMessage('primeira frase'));
    await waitFor(() =>
      events.some((e) => e.type === 'error' && e.code === 'TRANSLATION_FAILED'),
    );
    upstreams[0].results(resultsMessage('segunda frase'));
    await waitFor(() =>
      events.some((e) => e.type === 'translation' && e.text === 'PT segunda frase'),
    );
    expect(
      events.some((e) => e.type === 'translation' && e.text === 'PT primeira frase'),
    ).toBe(false);
    ws.close();
  });

  it('ao fechar, drena traduções/respostas pendentes antes de audio_closed', async () => {
    const llm = buildMockLlm();
    // Resposta com atraso para provar que o drain espera a resposta.
    llm.answer.mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 400));
      return 'Resposta com atraso';
    });
    const upstreams: FakeUpstream[] = [];
    const { app, wsUrl } = await buildAudioApp(
      llm as unknown as LlmProvider,
      buildMockConnect(upstreams),
    );
    const { ws, events } = await openAudioSocket(app, wsUrl, upstreams);
    upstreams[0].results(resultsMessage('pergunta final', { speechFinal: true, speakers: [1] }));
    await waitFor(() => events.some((e) => e.type === 'translation'));
    ws.send(JSON.stringify({ type: 'stop' }));
    await waitFor(() =>
      upstreams[0].sent.some(
        (s) => typeof s.data === 'string' && (s.data as string).includes('CloseStream'),
      ),
    );
    upstreams[0].close(1000);
    await waitFor(() => events.some((e) => e.type === 'audio_closed'), 5000);
    const answerIdx = events.findIndex((e) => e.type === 'answer');
    const closedIdx = events.findIndex((e) => e.type === 'audio_closed');
    expect(answerIdx).toBeGreaterThanOrEqual(0);
    expect(answerIdx).toBeLessThan(closedIdx);
  });

  // Etapa 5 — limites de plano no fluxo de áudio real. Usuário separado
  // ('test-user-audio-limits'): os 30 min semeados aqui não podem vazar
  // para os testes acima, que usam 'test-user-audio'.
  const LIMITS_USER = 'test-user-audio-limits';

  async function issueAudioTicketFor(app: FastifyInstance, userId: string): Promise<string> {
    const accessToken = jwt.sign({ sub: userId }, JWT_SECRET_TEST, { expiresIn: '15m' });
    const res = await app.inject({
      method: 'POST',
      url: '/v1/audio-ticket',
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { source_lang: 'multi' },
    });
    expect(res.statusCode).toBe(200);
    return (res.json() as { ticket: string }).ticket;
  }

  it('ticket bloqueado com 402 quando os minutos de áudio do plano estouram', async () => {
    await createConsentRecord(LIMITS_USER, {});
    await recordUsage(LIMITS_USER, 'audioMinutes', 30);
    const app = Fastify({ logger: false });
    await app.register(websocketPlugin);
    registerAudioStream(app, { provider: buildMockLlm() as unknown as LlmProvider });
    openedApps.push(app);
    const accessToken = jwt.sign({ sub: LIMITS_USER }, JWT_SECRET_TEST, { expiresIn: '15m' });
    const res = await app.inject({
      method: 'POST',
      url: '/v1/audio-ticket',
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { source_lang: 'multi' },
    });
    expect(res.statusCode).toBe(402);
    expect(res.json()).toMatchObject({
      error: 'PLAN_LIMIT_EXCEEDED',
      code: 'PLAN_LIMIT_EXCEEDED',
      plan: 'free',
      kind: 'audioMinutes',
      limit: 30,
      used: 30,
    });
  });

  it('/v1/audio-stream recusa a conexão (1008) quando os minutos acabam entre o ticket e a conexão', async () => {
    const userId = 'test-user-audio-limits-2';
    await createConsentRecord(userId, {});
    const llm = buildMockLlm();
    const upstreams: FakeUpstream[] = [];
    const { app, wsUrl } = await buildAudioApp(
      llm as unknown as LlmProvider,
      buildMockConnect(upstreams),
    );
    const ticket = await issueAudioTicketFor(app, userId);
    // Minutos esgotados depois da emissão do ticket.
    await recordUsage(userId, 'audioMinutes', 30);
    const ws = new WebSocket(`${wsUrl}?ticket=${ticket}`);
    openedSockets.push(ws);
    const closed = new Promise<number>((resolve) => {
      ws.on('close', (code) => resolve(code));
    });
    expect(await Promise.race([
      closed,
      new Promise<number>((_resolve, reject) =>
        setTimeout(() => reject(new Error('conexão não foi recusada')), 3000),
      ),
    ])).toBe(1008);
    expect(upstreams.length).toBe(0);
  });
});
