// Piloto controlado EN→PT-BR (Etapa 1) — roteiro de teste end-to-end em
// modo demo (sem chaves reais, sem rede externa).
//
// Cobre, de ponta a ponta e contra a API real (Fastify + WebSocket):
//  1. consentimento explícito de captura de áudio (POST /api/v1/consent/audio);
//  2. transcrição em inglês (STT mockado no lugar do Deepgram — o FakeStt
//     real só emite frases fixas em PT-BR, então o mock injeta a pergunta
//     em inglês "Tell me about yourself", como faria o Deepgram);
//  3. tradução para português (tradução mockada EN→PT-BR);
//  4. sugestão curta em inglês, baseada no CV/contexto do perfil;
//  5. interrupção da sessão (mensagem `stop` → fechamento 1000, token
//     single-use) e limpeza dos dados locais (DELETE /api/v1/me apaga
//     conta, consentimentos e registros dos sidecars JSON).
//
// O caminho com chaves reais (Deepgram/Anthropic) e o áudio real com
// sotaques/ruído NÃO são cobertos aqui: estão no checklist manual em
// docs/PILOT_CHECKLIST.md. O caminho de áudio real (/v1/audio-stream com
// upstream Deepgram mockado) já é coberto por audio-stream.test.ts; aqui
// só se verifica que, sem DEEPGRAM_API_KEY, o ticket retorna 503
// indicando o modo demo em /v1/stream.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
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
import { MockLlm, processTurn } from './pipeline.js';

process.env.JWT_SECRET = 'piloto-teste-segredo-com-mais-de-32-caracteres';
const dataDir = mkdtempSync(path.join(tmpdir(), 'interviewia-pilot-en-ptbr-'));
process.env.DATA_FILE = path.join(dataDir, 'local.json');
process.env.BILLING_DATA_FILE = path.join(dataDir, 'billing.json');
process.env.CONSENT_DATA_FILE = path.join(dataDir, 'consent.json');
delete process.env.DATABASE_URL;
delete process.env.DEEPGRAM_API_KEY;
delete process.env.ANTHROPIC_API_KEY;
delete process.env.STRIPE_SECRET_KEY;
delete process.env.STRIPE_WEBHOOK_SECRET;
delete process.env.BILLING_MOCK_WEBHOOK;

// CV do candidato (contexto do perfil), em inglês: é dele que a sugestão
// de resposta deve puxar os fatos — nunca inventar.
const CV_CONTEXT =
  'I have worked with Node.js for 5 years. I led a migration to microservices in 2023.';
const INTERVIEW_QUESTION_EN = 'Tell me about yourself';
const TRANSLATION_PT_BR = 'Conte-me sobre você';
const SUGGESTION_EN = 'I have worked with Node.js for 5 years, leading a migration to microservices in 2023.';

const waitFor = async (cond: () => boolean, timeoutMs = 5000): Promise<void> => {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error('timeout esperando condição do teste');
    await new Promise((r) => setTimeout(r, 25));
  }
};

/** STT mockado do piloto: emite a pergunta da entrevista em inglês. */
class PilotSttProvider implements SttProvider {
  private handlers = new Map<SttEventKind, SttEventHandler[]>();
  async start(): Promise<void> {}
  sendAudio(): void {
    this.emit('partial', { type: 'partial', text: 'Tell me about' });
    queueMicrotask(() => {
      this.emit('final', {
        type: 'final', text: INTERVIEW_QUESTION_EN, isFinal: true, language: 'en',
      });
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

/** Tradução mockada do piloto: EN→PT-BR da pergunta da entrevista. */
class PilotTranslationProvider implements TranslationProvider {
  private handlers = new Map<TranslationEventKind, TranslationEventHandler[]>();
  async start(): Promise<void> {}
  sendText(): void {
    queueMicrotask(() => {
      this.emit('final', { type: 'final', text: TRANSLATION_PT_BR });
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

describe('Piloto EN→PT-BR end-to-end (modo demo)', () => {
  let app: any;
  let wsUrl: string;
  let token: string;
  let userId: string;

  beforeAll(async () => {
    const Fastify = (await import('fastify')).default;
    const websocketPlugin = (await import('@fastify/websocket')).default;
    const { registerPlatform } = await import('./platform.js');
    const { registerBilling } = await import('./billing.js');
    const { registerLgpd } = await import('./lgpd.js');
    const { registerStream } = await import('./stream.js');
    const { registerAudioStream } = await import('./audio-stream.js');

    app = Fastify({ logger: false });
    await app.register(websocketPlugin);
    await registerPlatform(app);
    await app.register(registerBilling);
    await app.register(registerLgpd);
    registerStream(app, {
      createSttProvider: () => new PilotSttProvider(),
      createTranslationProvider: () => new PilotTranslationProvider(),
      createLlmProvider: () => ({
        translate: async (text: string) => text,
        answer: async () => SUGGESTION_EN,
      }),
    });
    registerAudioStream(app, {
      provider: {
        translate: async (text: string) => text,
        answer: async () => SUGGESTION_EN,
      },
    });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address() as { port: number };
    wsUrl = `ws://127.0.0.1:${address.port}/v1/stream`;

    const reg = await app.inject({
      method: 'POST', url: '/api/v1/auth/register',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ email: 'piloto@teste.com', password: 'senha-segura-123', name: 'Piloto' }),
    });
    expect(reg.statusCode).toBe(200);
    const regBody = JSON.parse(reg.body);
    token = regBody.accessToken;
    userId = regBody.user.id;
  });

  afterAll(async () => {
    await app.close();
    await new Promise((r) => setTimeout(r, 500));
    rmSync(dataDir, { recursive: true, force: true });
  });

  const auth = () => ({ authorization: `Bearer ${token}`, 'content-type': 'application/json' });

  it('consentimento explícito é registrado antes de qualquer captura', async () => {
    const res = await app.inject({
      method: 'POST', url: '/api/v1/consent/audio', headers: auth(),
      payload: JSON.stringify({}),
    });
    expect(res.statusCode).toBe(201);
    const body = JSON.parse(res.body);
    expect(body).toMatchObject({ userId, scope: 'audio_capture', granted: true, policyVersion: '1.0' });
    expect(body.grantedAt).toBeTruthy();
  });

  it('perfil com CV em inglês é criado e serve de contexto da sugestão', async () => {
    const res = await app.inject({
      method: 'POST', url: '/api/v1/profiles', headers: auth(),
      payload: JSON.stringify({ name: 'Dev Node.js', context: CV_CONTEXT }),
    });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).context).toBe(CV_CONTEXT);
  });

  it('sem DEEPGRAM_API_KEY, /v1/audio-ticket indica o modo demo em /v1/stream', async () => {
    const res = await app.inject({
      method: 'POST', url: '/v1/audio-ticket', headers: auth(),
      payload: JSON.stringify({ source_lang: 'en' }),
    });
    expect(res.statusCode).toBe(503);
    const body = JSON.parse(res.body);
    expect(body.error).toBe('DEEPGRAM_NOT_CONFIGURED');
    expect(body.demo_stream).toBe('/v1/stream');
  });

  it('fluxo completo: pergunta em EN → transcrição EN → tradução PT-BR → sugestão curta em EN', async () => {
    const session = await app.inject({
      method: 'POST', url: '/v1/session',
      headers: { authorization: `Bearer ${token}` },
      payload: {},
    });
    expect(session.statusCode).toBe(200);
    const sessionToken = JSON.parse(session.body).token as string;

    const ws = new WebSocket(`${wsUrl}?token=${sessionToken}`);
    const events: Array<Record<string, any>> = [];
    ws.on('message', (raw) => {
      events.push(JSON.parse(raw.toString()));
    });
    await new Promise<void>((resolve, reject) => {
      ws.on('open', () => resolve());
      ws.on('error', reject);
    });
    await waitFor(() => events.some((e) => e.type === 'audio_ready'));

    ws.send(JSON.stringify({
      type: 'configure', target_lang: 'pt-BR', mode: 'assist', context: CV_CONTEXT,
    }));
    ws.send(Buffer.from(new Int16Array(1600).buffer));

    await waitFor(() => events.some((e) => e.type === 'final'));
    await waitFor(() => events.some((e) => e.type === 'translated'));
    await waitFor(() => events.some((e) => e.type === 'answer'));

    // 2. Transcrição em inglês, com o idioma marcado.
    const final = events.find((e) => e.type === 'final');
    expect(final?.text).toBe(INTERVIEW_QUESTION_EN);
    expect(final?.lang).toBe('en');

    // 3. Tradução para português, ligada ao original.
    const translated = events.find((e) => e.type === 'translated');
    expect(translated?.original).toBe(INTERVIEW_QUESTION_EN);
    expect(translated?.translated).toBe(TRANSLATION_PT_BR);

    // 4. Sugestão curta em inglês, depois da tradução, baseada no CV.
    const translatedIdx = events.findIndex((e) => e.type === 'translated');
    const answer = events.find((e) => e.type === 'answer');
    if (!answer) throw new Error('evento answer não recebido');
    const answerIdx = events.findIndex((e) => e.type === 'answer');
    expect(answerIdx).toBeGreaterThan(translatedIdx);
    expect(answer?.id).toBe(1);
    expect(answer?.text).toBe(SUGGESTION_EN);
    expect(answer.text.length).toBeLessThanOrEqual(280);
    expect(answer?.text).toContain('Node.js');
    expect(typeof answer?.latency_ms).toBe('number');

    // 4b. Etapa 4 — a resposta carrega fontes, cobertura e cautela.
    // "Tell me about yourself" não tem sobreposição com o CV, então a
    // cobertura é 'none' e a sugestão sai marcada como não verificada
    // (o texto em si vem do LLM mockado do teste, não do CV).
    expect(answer?.coverage).toBe('none');
    expect(answer?.verified).toBe(false);
    expect(answer?.sources).toEqual([]);
    expect(answer?.caution).toBe('strict');

    // 5a. Interrupção: `stop` encerra a sessão com fechamento limpo.
    const closed = new Promise<number>((resolve) => {
      ws.on('close', (code) => resolve(code));
    });
    ws.send(JSON.stringify({ type: 'stop' }));
    expect(await closed).toBe(1000);

    // 5b. Etapa 3 — o `stop` envia o relatório da sessão antes de fechar:
    // latências por turno + p50/p95, contadores e modo demo, sem nenhum
    // texto de pergunta/transcrição/tradução/resposta.
    const metricsEvent = events.find((e) => e.type === 'session_metrics');
    expect(metricsEvent).toBeTruthy();
    const report = metricsEvent?.metrics as any;
    expect(report?.format).toBe('interviewia-session-metrics-v1');
    expect(report?.metrics?.demo).toBe(true);
    expect(report?.metrics?.turns).toBeGreaterThanOrEqual(1);
    expect(typeof report?.metrics?.stt?.p50).toBe('number');
    expect(typeof report?.metrics?.total?.p50).toBe('number');
    expect(JSON.stringify(report)).not.toContain(INTERVIEW_QUESTION_EN);
    expect(JSON.stringify(report)).not.toContain(TRANSLATION_PT_BR);
    expect(JSON.stringify(report)).not.toContain(SUGGESTION_EN);

    // O token da sessão é single-use: reutilizar não reconecta.
    const ws2 = new WebSocket(`${wsUrl}?token=${sessionToken}`);
    await new Promise<void>((resolve, reject) => {
      ws2.on('error', reject);
      ws2.on('close', (code) => {
        expect(code).toBe(1008);
        resolve();
      });
      ws2.on('open', () => {
        ws2.close(1008, 'Client closing after unexpected open');
      });
    });
  });

  it('processTurn em modo demo: EN→PT-BR via dicionário e resposta em EN fundamentada no CV', async () => {
    const llm = new MockLlm();
    const result = await processTurn(INTERVIEW_QUESTION_EN, 'pt-BR', CV_CONTEXT, llm, 'assist');
    expect(result.translation).toBe('[DEMO] conte-me sobre você');
    // "Tell me about yourself" não tem sobreposição de palavras com o CV,
    // então o MockLlm (grounding por keyword) responde que a informação não
    // está no perfil — sem inventar (Etapa 4, strict é o padrão).
    expect(result.answer).toContain("I don't have that information in my profile");
    expect(result.coverage).toBe('none');
    expect(result.verified).toBe(false);
    expect(result.sources).toEqual([]);
    const grounded = await processTurn(
      'Tell me about your experience with Node.js', 'pt-BR', CV_CONTEXT, llm, 'assist',
    );
    expect(grounded.answer).toContain('Based on your context');
    expect(grounded.answer).toContain('Node.js');
    // Sem contexto, a resposta em EN diz explicitamente que não encontrou
    // a informação — sem inventar dados do candidato.
    const noContext = await processTurn(INTERVIEW_QUESTION_EN, 'pt-BR', '', llm, 'assist');
    expect(noContext.answer).toContain("I don't have that information in my profile");
    expect(noContext.coverage).toBe('none');
    expect(noContext.verified).toBe(false);
  });

  it('limpeza dos dados locais: DELETE /me apaga conta, consentimentos e registros', async () => {
    const res = await app.inject({
      method: 'DELETE', url: '/api/v1/me', headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ deleted: true });

    const me = await app.inject({ method: 'GET', url: '/api/v1/me', headers: auth() });
    expect(me.statusCode).toBe(401);

    const local = JSON.parse(readFileSync(path.join(dataDir, 'local.json'), 'utf8'));
    expect(local.users.find((u: any) => u.id === userId)).toBeUndefined();
    expect(local.profiles.filter((p: any) => p.userId === userId)).toEqual([]);
    const consentPath = path.join(dataDir, 'consent.json');
    if (existsSync(consentPath)) {
      const consent = JSON.parse(readFileSync(consentPath, 'utf8'));
      expect(consent.consents.filter((c: any) => c.userId === userId)).toEqual([]);
    }
  });
});
