// Piloto EN→PT-BR (Etapa 2) — gate de consentimento de captura de áudio.
//
// Sem aceite válido da política atual (CURRENT_POLICY_VERSION), nada
// captura: POST /v1/session e POST /v1/audio-ticket respondem 403
// CONSENT_REQUIRED; a conexão WS é recusada (1008) mesmo com token
// emitido antes da revogação; e a revogação no meio da sessão ativa a
// encerra com evento CONSENT_REVOKED.
import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Fastify from 'fastify';
import websocketPlugin from '@fastify/websocket';
import WebSocket from 'ws';
import jwt from 'jsonwebtoken';
import { EventEmitter } from 'node:events';
import { registerStream } from './stream.js';
import { registerAudioStream } from './audio-stream.js';
import { createConsentRecord, revokeConsentRecord, listConsentRecords } from './lgpd.js';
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

const JWT_SECRET_TEST = '01234567890123456789012345678901';
const DEEPGRAM_KEY_TEST = 'test-deepgram-key';

delete process.env.DATABASE_URL;
const consentDir = mkdtempSync(path.join(tmpdir(), 'interviewia-consent-gate-'));
process.env.CONSENT_DATA_FILE = path.join(consentDir, 'consent.json');
// Etapa 5 — /v1/session e /v1/audio-ticket validam limites de plano
// (billing): o Store e o sidecar de billing também vão para um diretório
// temporário, para os testes não lerem nem escreverem ./data/ do repo.
const dataDir = mkdtempSync(path.join(tmpdir(), 'interviewia-consent-gate-data-'));
process.env.DATA_FILE = path.join(dataDir, 'local.json');
process.env.BILLING_DATA_FILE = path.join(dataDir, 'billing.json');

const waitFor = async (cond: () => boolean, timeoutMs = 5000): Promise<void> => {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error('timeout esperando condição do teste');
    await new Promise((r) => setTimeout(r, 25));
  }
};

const bearer = (userId: string) =>
  jwt.sign({ sub: userId }, JWT_SECRET_TEST, { expiresIn: '15m' });

async function grant(userId: string, policyVersion?: string): Promise<string> {
  const rec = await createConsentRecord(userId, policyVersion ? { policyVersion } : {});
  return rec.id as string;
}

async function revokeAll(userId: string): Promise<void> {
  const items = await listConsentRecords(userId);
  for (const item of items) {
    if (item.granted && !item.revokedAt) await revokeConsentRecord(item.id as string, userId);
  }
}

/** STT mínimo: emite um `final` em inglês por chunk de áudio. */
class GateSttProvider implements SttProvider {
  private handlers = new Map<SttEventKind, SttEventHandler[]>();
  async start(): Promise<void> {}
  sendAudio(): void {
    queueMicrotask(() => {
      this.emit('final', { type: 'final', text: 'Tell me about yourself', isFinal: true, language: 'en' });
    });
  }
  async stop(): Promise<void> {}
  on(kind: SttEventKind, handler: SttEventHandler): void {
    const list = this.handlers.get(kind) ?? [];
    list.push(handler);
    this.handlers.set(kind, list);
  }
  off(kind: SttEventKind, handler: SttEventHandler): void {
    this.handlers.set(kind, (this.handlers.get(kind) ?? []).filter((h) => h !== handler));
  }
  private emit(kind: SttEventKind, event: SttEvent): void {
    for (const h of this.handlers.get(kind) ?? []) h(event);
  }
}

class GateTranslationProvider implements TranslationProvider {
  private handlers = new Map<TranslationEventKind, TranslationEventHandler[]>();
  async start(): Promise<void> {}
  sendText(): void {
    queueMicrotask(() => {
      this.emit('final', { type: 'final', text: 'Conte-me sobre você' });
    });
  }
  async stop(): Promise<void> {}
  on(kind: TranslationEventKind, handler: TranslationEventHandler): void {
    const list = this.handlers.get(kind) ?? [];
    list.push(handler);
    this.handlers.set(kind, list);
  }
  off(kind: TranslationEventKind, handler: TranslationEventHandler): void {
    this.handlers.set(kind, (this.handlers.get(kind) ?? []).filter((h) => h !== handler));
  }
  private emit(kind: TranslationEventKind, event: TranslationEvent): void {
    for (const h of this.handlers.get(kind) ?? []) h(event);
  }
}

/** Upstream Deepgram mockado (mesmo padrão de audio-stream.test.ts). */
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
}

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

afterAll(() => {
  rmSync(consentDir, { recursive: true, force: true });
  rmSync(dataDir, { recursive: true, force: true });
});

async function buildStreamApp(): Promise<{ app: any; wsUrl: string }> {
  process.env.JWT_SECRET = JWT_SECRET_TEST;
  const app = Fastify({ logger: false });
  await app.register(websocketPlugin);
  registerStream(app, {
    createSttProvider: () => new GateSttProvider(),
    createTranslationProvider: () => new GateTranslationProvider(),
    createLlmProvider: () => ({
      translate: async (text: string) => text,
      answer: async () => 'Short suggestion in English.',
    }),
    // Re-verificação rápida para os testes de revogação em sessão ativa.
    consentRecheckMs: 100,
  });
  await app.listen({ port: 0, host: '127.0.0.1' });
  openedApps.push(app);
  const address = app.server.address() as { port: number };
  return { app, wsUrl: `ws://127.0.0.1:${address.port}/v1/stream` };
}

async function issueSessionToken(app: any, userId: string): Promise<{ status: number; body: any }> {
  const res = await app.inject({
    method: 'POST',
    url: '/v1/session',
    headers: { authorization: `Bearer ${bearer(userId)}` },
    payload: {},
  });
  return { status: res.statusCode, body: res.json() as any };
}

async function openStreamSocket(
  wsUrl: string,
  token: string,
): Promise<{ ws: WebSocket; events: Array<Record<string, any>> }> {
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
  return { ws, events };
}

describe('Gate de consentimento — POST /v1/session', () => {
  it('sem consentimento → 403 CONSENT_REQUIRED, sem criar sessão', async () => {
    const { app } = await buildStreamApp();
    const { status, body } = await issueSessionToken(app, 'gate-sem-consentimento');
    expect(status).toBe(403);
    expect(body.error).toBe('CONSENT_REQUIRED');
    expect(String(body.message)).toContain('/api/v1/consent/audio');
  });

  it('consentimento revogado → 403 CONSENT_REQUIRED', async () => {
    const { app } = await buildStreamApp();
    const userId = 'gate-revogado';
    await grant(userId);
    await revokeAll(userId);
    const { status, body } = await issueSessionToken(app, userId);
    expect(status).toBe(403);
    expect(body.error).toBe('CONSENT_REQUIRED');
  });

  it('consentimento com versão de política antiga (0.9) → 403', async () => {
    const { app } = await buildStreamApp();
    const userId = 'gate-versao-antiga';
    await grant(userId, '0.9');
    const { status, body } = await issueSessionToken(app, userId);
    expect(status).toBe(403);
    expect(body.error).toBe('CONSENT_REQUIRED');
  });

  it('consentimento válido (política atual) → 200 com token', async () => {
    const { app } = await buildStreamApp();
    const userId = 'gate-valido';
    await grant(userId);
    const { status, body } = await issueSessionToken(app, userId);
    expect(status).toBe(200);
    expect(typeof body.token).toBe('string');
    expect(body.expires_in).toBe(300);
  });

  it('consentimento com versão mais recente que a atual (2.0) → 200', async () => {
    const { app } = await buildStreamApp();
    const userId = 'gate-versao-nova';
    await grant(userId, '2.0');
    const { status } = await issueSessionToken(app, userId);
    expect(status).toBe(200);
  });
});

describe('Gate de consentimento — POST /v1/audio-ticket', () => {
  let savedDeepgramKey: string | undefined;

  beforeAll(() => {
    savedDeepgramKey = process.env.DEEPGRAM_API_KEY;
    process.env.DEEPGRAM_API_KEY = DEEPGRAM_KEY_TEST;
  });

  afterAll(() => {
    if (savedDeepgramKey !== undefined) process.env.DEEPGRAM_API_KEY = savedDeepgramKey;
    else delete process.env.DEEPGRAM_API_KEY;
  });

  async function buildAudioApp(): Promise<{ app: any; wsUrl: string }> {
    process.env.JWT_SECRET = JWT_SECRET_TEST;
    const app = Fastify({ logger: false });
    await app.register(websocketPlugin);
    registerAudioStream(app, {
      provider: {
        translate: async (text: string) => text,
        answer: async () => 'Short suggestion in English.',
      },
      connect: (url: string, options: WebSocket.ClientOptions): WebSocket => {
        const ws = new FakeUpstream();
        (globalThis as any).__gateUpstreams ??= [];
        (globalThis as any).__gateUpstreams.push(ws);
        return ws as unknown as WebSocket;
      },
      consentRecheckMs: 100,
    });
    await app.listen({ port: 0, host: '127.0.0.1' });
    openedApps.push(app);
    const address = app.server.address() as { port: number };
    return { app, wsUrl: `ws://127.0.0.1:${address.port}/v1/audio-stream` };
  }

  it('sem consentimento → 403 CONSENT_REQUIRED, sem emitir ticket', async () => {
    const { app } = await buildAudioApp();
    const res = await app.inject({
      method: 'POST',
      url: '/v1/audio-ticket',
      headers: { authorization: `Bearer ${bearer('gate-ticket-sem-consentimento')}` },
      payload: { source_lang: 'en' },
    });
    expect(res.statusCode).toBe(403);
    expect((res.json() as any).error).toBe('CONSENT_REQUIRED');
  });

  it('com consentimento válido → 200 com ticket', async () => {
    const { app } = await buildAudioApp();
    await grant('gate-ticket-valido');
    const res = await app.inject({
      method: 'POST',
      url: '/v1/audio-ticket',
      headers: { authorization: `Bearer ${bearer('gate-ticket-valido')}` },
      payload: { source_lang: 'en' },
    });
    expect(res.statusCode).toBe(200);
    expect(typeof (res.json() as any).ticket).toBe('string');
  });

  it('ticket emitido antes da revogação não conecta: WS fecha 1008 sem tocar no upstream', async () => {
    (globalThis as any).__gateUpstreams = [];
    const { app, wsUrl } = await buildAudioApp();
    const userId = 'gate-audio-revogado';
    await grant(userId);
    const ticketRes = await app.inject({
      method: 'POST',
      url: '/v1/audio-ticket',
      headers: { authorization: `Bearer ${bearer(userId)}` },
      payload: { source_lang: 'en' },
    });
    expect(ticketRes.statusCode).toBe(200);
    const ticket = (ticketRes.json() as any).ticket as string;
    await revokeAll(userId);

    const ws = new WebSocket(`${wsUrl}?ticket=${ticket}`);
    openedSockets.push(ws);
    const closed = new Promise<number>((resolve) => {
      ws.on('close', (code) => resolve(code));
    });
    await new Promise<void>((resolve, reject) => {
      ws.on('open', () => resolve());
      ws.on('error', reject);
    });
    expect(await closed).toBe(1008);
    expect(((globalThis as any).__gateUpstreams as FakeUpstream[]).length).toBe(0);
  });
});

describe('Gate de consentimento — conexão WS /v1/stream', () => {
  it('token emitido antes da revogação não conecta (1008)', async () => {
    const { app, wsUrl } = await buildStreamApp();
    const userId = 'gate-stream-revogado';
    await grant(userId);
    const { status, body } = await issueSessionToken(app, userId);
    expect(status).toBe(200);
    await revokeAll(userId);

    const ws = new WebSocket(`${wsUrl}?token=${body.token}`);
    openedSockets.push(ws);
    const closed = new Promise<number>((resolve) => {
      ws.on('close', (code) => resolve(code));
    });
    await new Promise<void>((resolve, reject) => {
      ws.on('open', () => resolve());
      ws.on('error', reject);
    });
    expect(await closed).toBe(1008);
  });

  it('revogação no meio da sessão ativa encerra com CONSENT_REVOKED', async () => {
    const { app, wsUrl } = await buildStreamApp();
    const userId = 'gate-stream-ativo';
    await grant(userId);
    const { status, body } = await issueSessionToken(app, userId);
    expect(status).toBe(200);
    const { ws, events } = await openStreamSocket(wsUrl, body.token);
    await waitFor(() => events.some((e) => e.type === 'audio_ready'));
    expect(ws.readyState).toBe(WebSocket.OPEN);

    await revokeAll(userId);

    const closed = new Promise<number>((resolve) => {
      ws.on('close', (code) => resolve(code));
    });
    await waitFor(() =>
      events.some((e) => e.type === 'error' && e.code === 'CONSENT_REVOKED'),
    );
    expect(await closed).toBe(1008);
  });

  it('com consentimento válido a sessão segue normalmente após o `configure` do onopen', async () => {
    const { app, wsUrl } = await buildStreamApp();
    const userId = 'gate-stream-valido';
    await grant(userId);
    const { status, body } = await issueSessionToken(app, userId);
    expect(status).toBe(200);
    const { ws, events } = await openStreamSocket(wsUrl, body.token);
    // `configure` enviado imediatamente no onopen (antes do audio_ready):
    // o buffer do gate não pode perdê-lo — o modo assist deve gerar
    // a sugestão em inglês.
    ws.send(JSON.stringify({ type: 'configure', target_lang: 'pt-BR', mode: 'assist', context: 'Node.js' }));
    await waitFor(() => events.some((e) => e.type === 'audio_ready'));
    ws.send(Buffer.from(new Int16Array(1600).buffer));
    await waitFor(() => events.some((e) => e.type === 'final'));
    await waitFor(() => events.some((e) => e.type === 'translated'));
    await waitFor(() => events.some((e) => e.type === 'answer'));
    const final = events.find((e) => e.type === 'final');
    expect(final?.text).toBe('Tell me about yourself');
    expect(final?.lang).toBe('en');
    expect(events.find((e) => e.type === 'translated')?.translated).toBe('Conte-me sobre você');
    expect(events.find((e) => e.type === 'answer')?.text).toBe('Short suggestion in English.');
    ws.close();
  });
});
