// Etapa 5 do piloto EN→PT-BR — limites de plano aplicados no fluxo real.
//
// Antes desta etapa, checkPlanLimit/recordUsage existiam em billing.ts mas
// nenhuma rota os chamava (achado do AUDIT.md). Estes testes provam o
// enforcement nas rotas:
//  - POST /api/v1/sessions e POST /v1/session bloqueiam com 402 quando as
//    sessões/mês do plano estouram;
//  - POST /v1/audio-ticket (e a aceitação de /v1/stream) bloqueiam com 402
//    quando os minutos de áudio/mês estouram;
//  - POST /api/v1/documents bloqueia o 4º upload do plano free (o caso que
//    falhava no CI — ver billing.test.ts e AUDIT.md);
//  - assinatura cancelada/vencida/pendente não vale como plano pago;
//  - os contadores incrementam após o uso permitido — inclusive os minutos
//    de áudio, medidos dos bytes recebidos na sessão de streaming.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import type { FastifyInstance } from 'fastify';
import type {
  SttEventHandler,
  SttEventKind,
  SttProvider,
  TranslationEventHandler,
  TranslationEventKind,
  TranslationProvider,
} from '@interviewia/providers';

process.env.JWT_SECRET = 'etapa5-teste-segredo-com-mais-de-32-caracteres';
const dataDir = mkdtempSync(path.join(tmpdir(), 'interviewia-plan-limits-'));
process.env.DATA_FILE = path.join(dataDir, 'local.json');
process.env.BILLING_DATA_FILE = path.join(dataDir, 'billing.json');
process.env.CONSENT_DATA_FILE = path.join(dataDir, 'consent.json');
delete process.env.DATABASE_URL;
delete process.env.DEEPGRAM_API_KEY;
delete process.env.ANTHROPIC_API_KEY;
delete process.env.STRIPE_SECRET_KEY;
delete process.env.STRIPE_WEBHOOK_SECRET;
delete process.env.BILLING_MOCK_WEBHOOK;

const waitFor = async (cond: () => boolean | Promise<boolean>, timeoutMs = 5000): Promise<void> => {
  const start = Date.now();
  while (!(await cond())) {
    if (Date.now() - start > timeoutMs) throw new Error('timeout esperando condição do teste');
    await new Promise((r) => setTimeout(r, 25));
  }
};

/** STT mockado mínimo: só precisa iniciar/parar e receber áudio. */
class SilentSttProvider implements SttProvider {
  private handlers = new Map<SttEventKind, SttEventHandler[]>();
  async start(): Promise<void> {}
  sendAudio(): void {}
  async stop(): Promise<void> {}
  on(kind: SttEventKind, handler: SttEventHandler): void {
    const list = this.handlers.get(kind) ?? [];
    list.push(handler);
    this.handlers.set(kind, list);
  }
  off(kind: SttEventKind, handler: SttEventHandler): void {
    this.handlers.set(kind, (this.handlers.get(kind) ?? []).filter((h) => h !== handler));
  }
}

/** Tradução mockada mínima: só precisa iniciar/parar. */
class SilentTranslationProvider implements TranslationProvider {
  private handlers = new Map<TranslationEventKind, TranslationEventHandler[]>();
  async start(): Promise<void> {}
  sendText(): void {}
  async stop(): Promise<void> {}
  on(kind: TranslationEventKind, handler: TranslationEventHandler): void {
    const list = this.handlers.get(kind) ?? [];
    list.push(handler);
    this.handlers.set(kind, list);
  }
  off(kind: TranslationEventKind, handler: TranslationEventHandler): void {
    this.handlers.set(kind, (this.handlers.get(kind) ?? []).filter((h) => h !== handler));
  }
}

describe('Limites de plano aplicados no fluxo real (Etapa 5)', () => {
  let app: FastifyInstance;
  let wsUrl: string;
  let billing: typeof import('./billing.js');
  let userSeq = 0;

  beforeAll(async () => {
    const Fastify = (await import('fastify')).default;
    const websocketPlugin = (await import('@fastify/websocket')).default;
    const { registerPlatform } = await import('./platform.js');
    const { registerBilling } = await import('./billing.js');
    const { registerLgpd } = await import('./lgpd.js');
    const { registerStream } = await import('./stream.js');
    const { registerAudioStream } = await import('./audio-stream.js');
    billing = await import('./billing.js');

    app = Fastify({ logger: false });
    await app.register(websocketPlugin);
    await registerPlatform(app);
    await app.register(registerBilling);
    await app.register(registerLgpd);
    registerStream(app, {
      createSttProvider: () => new SilentSttProvider(),
      createTranslationProvider: () => new SilentTranslationProvider(),
      createLlmProvider: () => ({
        translate: async (text: string) => text,
        answer: async () => 'Short suggestion in English.',
      }),
    });
    registerAudioStream(app, {
      provider: {
        translate: async (text: string) => text,
        answer: async () => 'Short suggestion in English.',
      },
    });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address() as { port: number };
    wsUrl = `ws://127.0.0.1:${address.port}/v1/stream`;
  });

  afterAll(async () => {
    await app.close();
    await new Promise((r) => setTimeout(r, 500));
    rmSync(dataDir, { recursive: true, force: true });
  });

  async function newUser(): Promise<{ token: string; userId: string }> {
    userSeq += 1;
    const reg = await app.inject({
      method: 'POST', url: '/api/v1/auth/register',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ email: `limites${userSeq}@teste.com`, password: 'senha-segura-123', name: `Limites ${userSeq}` }),
    });
    expect(reg.statusCode).toBe(200);
    const body = JSON.parse(reg.body);
    return { token: body.accessToken, userId: body.user.id };
  }

  const auth = (token: string) => ({ authorization: `Bearer ${token}`, 'content-type': 'application/json' });

  async function grantConsent(token: string): Promise<void> {
    const res = await app.inject({
      method: 'POST', url: '/api/v1/consent/audio', headers: auth(token),
      payload: JSON.stringify({}),
    });
    expect(res.statusCode).toBe(201);
  }

  async function createSession(token: string): Promise<{ statusCode: number; body: string }> {
    return app.inject({
      method: 'POST', url: '/api/v1/sessions', headers: auth(token),
      payload: JSON.stringify({ mode: 'assist' }),
    });
  }

  async function uploadDoc(token: string, name: string): Promise<{ statusCode: number; body: string }> {
    const boundary = '----plan-limits-doc-boundary';
    const payload = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: text/plain\r\n\r\nconteudo do documento\r\n--${boundary}--\r\n`,
    );
    return app.inject({
      method: 'POST', url: '/api/v1/documents',
      headers: { authorization: `Bearer ${token}`, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload,
    });
  }

  interface UsageBody { used: Record<string, number>; plan: string; remaining: Record<string, number> }

  async function usage(token: string): Promise<UsageBody> {
    const res = await app.inject({ method: 'GET', url: '/api/v1/billing/usage', headers: auth(token) });
    expect(res.statusCode).toBe(200);
    return JSON.parse(res.body) as UsageBody;
  }

  async function recordAudioMinutes(token: string, minutes: number): Promise<void> {
    const res = await app.inject({
      method: 'POST', url: '/api/v1/billing/usage/check', headers: auth(token),
      payload: JSON.stringify({ kind: 'audioMinutes', amount: minutes, record: true }),
    });
    expect(res.statusCode).toBe(200);
  }

  it('sessão bloqueada quando o limite de sessões do free estoura (5 + 1)', async () => {
    const { token } = await newUser();
    for (let i = 0; i < 5; i++) {
      const s = await createSession(token);
      expect(s.statusCode).toBe(200);
    }
    const blocked = await createSession(token);
    expect(blocked.statusCode).toBe(402);
    expect(JSON.parse(blocked.body)).toMatchObject({
      error: 'PLAN_LIMIT_EXCEEDED', code: 'PLAN_LIMIT_EXCEEDED',
      plan: 'free', kind: 'sessions', limit: 5, used: 5,
    });
    expect((await usage(token)).used.sessions).toBe(5);
  });

  it('POST /v1/session bloqueado quando as sessões do mês estouraram', async () => {
    const { token } = await newUser();
    await grantConsent(token);
    for (let i = 0; i < 5; i++) {
      expect((await createSession(token)).statusCode).toBe(200);
    }
    const res = await app.inject({
      method: 'POST', url: '/v1/session',
      headers: { authorization: `Bearer ${token}` },
      payload: {},
    });
    expect(res.statusCode).toBe(402);
    expect(JSON.parse(res.body)).toMatchObject({
      error: 'PLAN_LIMIT_EXCEEDED', plan: 'free', kind: 'sessions', limit: 5, used: 5,
    });
  });

  it('áudio bloqueado quando os minutos estouram: /v1/session e /v1/audio-ticket dão 402', async () => {
    const { token } = await newUser();
    await grantConsent(token);
    await recordAudioMinutes(token, 30);

    const session = await app.inject({
      method: 'POST', url: '/v1/session',
      headers: { authorization: `Bearer ${token}` },
      payload: {},
    });
    expect(session.statusCode).toBe(402);
    expect(JSON.parse(session.body)).toMatchObject({
      error: 'PLAN_LIMIT_EXCEEDED', plan: 'free', kind: 'audioMinutes', limit: 30, used: 30,
    });

    // Sem DEEPGRAM_API_KEY o ticket daria 503 em modo demo — mas o limite
    // (402) é verificado antes e tem precedência.
    const ticket = await app.inject({
      method: 'POST', url: '/v1/audio-ticket', headers: auth(token),
      payload: JSON.stringify({ source_lang: 'en' }),
    });
    expect(ticket.statusCode).toBe(402);
    expect(JSON.parse(ticket.body)).toMatchObject({
      error: 'PLAN_LIMIT_EXCEEDED', plan: 'free', kind: 'audioMinutes', limit: 30, used: 30,
    });
  });

  it('documento bloqueado no 4º upload do plano free (o caso que falhava no CI)', async () => {
    const { token } = await newUser();
    for (let i = 0; i < 3; i++) {
      const up = await uploadDoc(token, `doc${i}.txt`);
      expect(up.statusCode).toBe(200);
    }
    const blocked = await uploadDoc(token, 'doc3.txt');
    expect(blocked.statusCode).toBe(402);
    expect(JSON.parse(blocked.body)).toMatchObject({
      error: 'PLAN_LIMIT_EXCEEDED', code: 'PLAN_LIMIT_EXCEEDED',
      plan: 'free', kind: 'documents', limit: 3, used: 3,
    });
    const docs = await app.inject({ method: 'GET', url: '/api/v1/documents', headers: auth(token) });
    expect(JSON.parse(docs.body).items).toHaveLength(3);
    expect((await usage(token)).used.documents).toBe(3);
  });

  it('assinatura cancelada, vencida (past_due) ou pendente não vale como plano pago', async () => {
    const { token, userId } = await newUser();

    await billing.upsertSubscription(userId, { plan: 'pro', status: 'canceled' });
    let sub = await app.inject({ method: 'GET', url: '/api/v1/billing/subscription', headers: auth(token) });
    expect(JSON.parse(sub.body)).toMatchObject({ plan: 'free', status: 'canceled' });

    await billing.upsertSubscription(userId, { plan: 'pro', status: 'past_due' });
    sub = await app.inject({ method: 'GET', url: '/api/v1/billing/subscription', headers: auth(token) });
    expect(JSON.parse(sub.body)).toMatchObject({ plan: 'free', status: 'past_due' });

    await billing.upsertSubscription(userId, { plan: 'pro', status: 'pending' });
    sub = await app.inject({ method: 'GET', url: '/api/v1/billing/subscription', headers: auth(token) });
    expect(JSON.parse(sub.body)).toMatchObject({ plan: 'free', status: 'pending' });

    // Cancelada: o limite que vale é o do free (5 sessões, não 100).
    const check = await app.inject({
      method: 'POST', url: '/api/v1/billing/usage/check', headers: auth(token),
      payload: JSON.stringify({ kind: 'sessions', amount: 6 }),
    });
    expect(check.statusCode).toBe(402);
    expect(JSON.parse(check.body)).toMatchObject({ plan: 'free', kind: 'sessions', limit: 5 });

    // Controle positivo: ativa, o pro vale (100 sessões).
    await billing.upsertSubscription(userId, { plan: 'pro', status: 'active' });
    sub = await app.inject({ method: 'GET', url: '/api/v1/billing/subscription', headers: auth(token) });
    expect(JSON.parse(sub.body)).toMatchObject({ plan: 'pro', status: 'active' });
    const ok = await app.inject({
      method: 'POST', url: '/api/v1/billing/usage/check', headers: auth(token),
      payload: JSON.stringify({ kind: 'sessions', amount: 95 }),
    });
    expect(ok.statusCode).toBe(200);
    expect(JSON.parse(ok.body)).toMatchObject({ allowed: true, plan: 'pro', limit: 100 });
  });

  it('contadores incrementam após uso permitido (sessão, documento e /api/v1/usage real)', async () => {
    const { token } = await newUser();
    expect((await usage(token)).used).toEqual({ sessions: 0, audioMinutes: 0, documents: 0, agents: 0 });

    expect((await createSession(token)).statusCode).toBe(200);
    expect((await uploadDoc(token, 'cv.txt')).statusCode).toBe(200);

    const u = await usage(token);
    expect(u.used).toMatchObject({ sessions: 1, audioMinutes: 0, documents: 1 });
    expect(u.plan).toBe('free');

    const overview = await app.inject({ method: 'GET', url: '/api/v1/usage', headers: auth(token) });
    expect(overview.statusCode).toBe(200);
    expect(JSON.parse(overview.body)).toMatchObject({
      sessions: 1, minutesBilled: 0, documents: 1, plan: 'free', mode: 'metering',
    });
  });

  it('minutos de áudio são registrados após sessão de streaming permitida (bytes medidos)', async () => {
    const { token } = await newUser();
    await grantConsent(token);
    const session = await app.inject({
      method: 'POST', url: '/v1/session',
      headers: { authorization: `Bearer ${token}` },
      payload: {},
    });
    expect(session.statusCode).toBe(200);
    const sessionToken = JSON.parse(session.body).token as string;

    const ws = new WebSocket(`${wsUrl}?token=${sessionToken}`);
    const events: Array<Record<string, unknown>> = [];
    ws.on('message', (raw) => {
      events.push(JSON.parse(raw.toString()));
    });
    await new Promise<void>((resolve, reject) => {
      ws.on('open', () => resolve());
      ws.on('error', reject);
    });
    await waitFor(() => events.some((e) => e.type === 'audio_ready'));

    // 32 000 bytes = 1 s de PCM16 mono 16 kHz = 1 minuto iniciado.
    ws.send(Buffer.from(new Int16Array(16000).buffer));
    ws.close();

    await waitFor(async () => (await usage(token)).used.audioMinutes >= 1);
    expect((await usage(token)).used.audioMinutes).toBe(1);
  });

  it('/v1/stream recusa a conexão quando os minutos acabam entre o token e a conexão', async () => {
    const { token } = await newUser();
    await grantConsent(token);
    const session = await app.inject({
      method: 'POST', url: '/v1/session',
      headers: { authorization: `Bearer ${token}` },
      payload: {},
    });
    expect(session.statusCode).toBe(200);
    const sessionToken = JSON.parse(session.body).token as string;

    // Minutos esgotados depois da emissão do token.
    await recordAudioMinutes(token, 30);

    const ws = new WebSocket(`${wsUrl}?token=${sessionToken}`);
    const closed = new Promise<number>((resolve) => {
      ws.on('close', (code) => resolve(code));
    });
    expect(await Promise.race([
      closed,
      new Promise<number>((_resolve, reject) =>
        setTimeout(() => reject(new Error('conexão não foi recusada')), 3000)),
    ])).toBe(1008);
  });

  it('audioMinutesFromBytes: minuto iniciado conta; 0 bytes não registra nada', () => {
    expect(billing.audioMinutesFromBytes(0)).toBe(0);
    expect(billing.audioMinutesFromBytes(-100)).toBe(0);
    expect(billing.audioMinutesFromBytes(1)).toBe(1);
    expect(billing.audioMinutesFromBytes(32_000)).toBe(1);
    expect(billing.audioMinutesFromBytes(1_920_000)).toBe(1);
    expect(billing.audioMinutesFromBytes(1_920_001)).toBe(2);
  });
});
