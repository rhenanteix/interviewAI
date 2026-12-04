import type { FastifyInstance } from 'fastify';
import WebSocket from 'ws';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { createSttProvider, createTranslationProvider, resolveSttConfig, resolveTranslationConfig } from '@interviewia/providers';
import { MockLlm } from './pipeline.js';
import type { LlmProvider } from './pipeline.js';
// Etapa 4 — fontes da resposta e nível de cautela da sessão.
import { groundedSources, parseCaution, DEFAULT_CAUTION, type CautionLevel } from './pipeline.js';
// Piloto EN→PT-BR (Etapa 2) — gate de consentimento: sem aceite válido de
// captura de áudio (lgpd.ts) não se cria sessão nem se aceita conexão WS.
import { hasValidAudioConsent } from './lgpd.js';
// Etapa 5 do piloto — limites de plano: sessões/mês e minutos de áudio/mês
// validados antes de criar a sessão; os minutos de áudio medidos (bytes
// recebidos) são registrados no fechamento da sessão (recordAudioMinutes).
import { checkPlanLimit, planLimitExceededBody, recordAudioMinutes } from './billing.js';
import { AnthropicProvider } from './provider.js';
// Etapa 3 do piloto — métricas por turno/sessão (só latências, contagens
// e códigos; nunca texto/transcrição/áudio).
import { SessionMetrics, type TurnLatencies } from './session-metrics.js';
import type {
  SttProvider,
  SttProviderConfig,
  TranslationProvider,
  TranslationProviderConfig,
} from '@interviewia/providers';

const SESSION_TTL_MS = 5 * 60 * 1000; // 5 minutos
const IDLE_TIMEOUT_MS = 30 * 1000; // 30 segundos sem atividade
const MAX_FRAME_BYTES = 64_000; // ~2s de PCM16 mono 16 kHz
const MAX_TOTAL_BYTES = 96_000_000; // 96 MB por sessão
const MAX_CONNECTIONS_PER_CLIENT = 5;

// Resolução de providers (contrato da Fase 2): resolveSttConfig /
// resolveTranslationConfig vêm de '@interviewia/providers' (provider-factory).
// Prioridade: DEEPGRAM_API_KEY → deepgram; WHISPER_URL → whisper; sem
// chaves → fake (modo demo, nunca quebra). Overrides STT_PROVIDER /
// TRANSLATION_PROVIDER com fallback seguro para fake/demo.

// --- Contratos Zod ---

export const sessionRequest = z.object({});

export const sessionResponse = z.object({
  token: z.string(),
  expires_in: z.number(),
});

export const streamMessageIn = z.object({
  type: z.enum(['configure', 'stop', 'metrics']),
  target_lang: z.enum(['pt-BR', 'en', 'es']).optional(),
  context: z.string().max(12000).optional(),
  // Modo da sessão: 'assist' (tradução + sugestão de resposta) é o padrão;
  // 'translate' desliga a sugestão (só tradução). A extensão e o console
  // web usam o padrão quando não enviam 'configure'.
  mode: z.enum(['assist', 'translate']).optional(),
  // Etapa 4 — nível de cautela da sugestão (`strict` é o padrão seguro;
  // `balanced`/`loose` permitem resposta genérica sem inventar fatos).
  caution: z.enum(['strict', 'balanced', 'loose']).optional(),
});

export const streamEventOut = z.object({
  type: z.enum(['partial', 'final', 'error', 'audio_ready', 'audio_closed', 'translated', 'answer', 'session_metrics']),
  text: z.string().optional(),
  lang: z.string().optional(),
  code: z.string().optional(),
  message: z.string().optional(),
  at: z.number().optional(),
  original: z.string().optional(),
  translated: z.string().optional(),
  sample_rate: z.number().optional(),
  // Sugestão de resposta (Fase 4): mesmo formato que o console web já
  // consome em /v1/realtime e /v1/audio-stream — {type:'answer', id,
  // text, latency_ms, speaker}. `id` é o nº do turno; `latency_ms` mede
  // só a geração da resposta (não inclui STT/tradução).
  id: z.number().optional(),
  latency_ms: z.number().optional(),
  // Diarização (contrato compartilhado): o evento final carrega speaker,
  // speakers e confidence; o parcial carrega speaker (e confidence, quando o
  // provider informar). Ausentes quando o provider não diariza (ex.: fake).
  speaker: z.number().optional(),
  confidence: z.number().optional(),
  speakers: z.array(z.number()).optional(),
  // Provider efetivo da sessão, resolvido por resolveSttConfig /
  // resolveTranslationConfig no momento da conexão.
  provider: z
    .object({
      stt: z.string(),
      translation: z.string(),
      diarization: z.boolean(),
      demo: z.boolean(),
    })
    .optional(),
  // Latência por turno: stt = do primeiro frame de áudio do turno até o
  // evento final; translation = do final até a tradução; total = stt +
  // translation (nunca inclui o tempo desde o início da sessão).
  sttLatency_ms: z.number().optional(),
  translationLatency_ms: z.number().optional(),
  totalLatency_ms: z.number().optional(),
  // Etapa 3 — latência da sugestão (tradução → resposta) e tempo até o
  // primeiro parcial do turno; `metrics` carrega o relatório exportável
  // da sessão (evento `session_metrics`, sem conteúdo sensível).
  answerLatency_ms: z.number().optional(),
  timeToFirstPartial_ms: z.number().optional(),
  metrics: z.unknown().optional(),
  // Etapa 4 — origem do contexto usado pela resposta (antes `sources`
  // era fixo vazio): trechos do perfil/documento que fundamentam a
  // sugestão; `verified` é false quando nenhuma fonte cobre a pergunta.
  sources: z
    .array(
      z.object({
        kind: z.enum(['profile', 'document']),
        label: z.string(),
        quote: z.string(),
        documentId: z.string().optional(),
        chunkIndex: z.number().optional(),
      }),
    )
    .optional(),
  coverage: z.enum(['covered', 'none']).optional(),
  verified: z.boolean().optional(),
  caution: z.enum(['strict', 'balanced', 'loose']).optional(),
});

// --- Estado global da API ---

const sessions = new Map<string, { expires: number; userId: string }>();
const connectionsByClient = new Map<string, Set<WebSocket>>();

function getClientKey(req: { headers: Record<string, string> }): string {
  return (
    req.headers['x-forwarded-for']?.split(',')[0]?.trim() ??
    req.headers['x-real-ip'] ??
    'unknown'
  );
}

function cleanupExpiredSessions(): void {
  const now = Date.now();
  for (const [k, v] of sessions) {
    if (v.expires < now) sessions.delete(k);
  }
}

function pruneClosedConnections(clientKey: string): void {
  const set = connectionsByClient.get(clientKey);
  if (!set) return;
  for (const ws of set) {
    if (ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
      set.delete(ws);
    }
  }
  if (set.size === 0) connectionsByClient.delete(clientKey);
}

export interface StreamOptions {
  // Costura de testes: permite injetar providers mockados sem tocar no
  // ambiente. Em produção, sempre usa a factory de '@interviewia/providers'.
  createSttProvider?: (config: SttProviderConfig) => SttProvider;
  createTranslationProvider?: (config: TranslationProviderConfig) => TranslationProvider;
  // LLM da sugestão de resposta (Fase 4): sem injeção, usa Anthropic com
  // ANTHROPIC_API_KEY e MockLlm (demo) sem ela — o mesmo critério de
  // index.ts. Injetável para testes não dependerem de rede nem de chave.
  createLlmProvider?: () => LlmProvider;
  // Gate de consentimento (Etapa 2 do piloto): sem consentimento válido
  // de captura de áudio não se cria sessão nem se aceita conexão WS.
  // Injetável para testes; por padrão usa o registro real da API.
  checkAudioConsent?: (userId: string) => Promise<boolean>;
  // Intervalo da re-verificação de consentimento em sessões ativas
  // (revogação no meio da sessão encerra com CONSENT_REVOKED). Padrão 10 s.
  consentRecheckMs?: number;
}

export function registerStream(app: FastifyInstance, options: StreamOptions = {}): void {
  // Sem JWT_SECRET a API nem sobe (validado em index.ts); sem fallback inseguro.
  const jwtSecret = process.env.JWT_SECRET as string;

  app.post('/v1/session', async (req, reply) => {
    sessionRequest.parse(req.body);
    cleanupExpiredSessions();

    if (!jwtSecret || jwtSecret.length < 32) {
      return reply.code(503).send({ error: 'JWT_SECRET_REQUIRED' });
    }

    // A sessão de streaming pertence ao usuário autenticado (Bearer),
    // não a um id aleatório: o áudio/transcrição ficam vinculados à conta.
    let userId = '';
    try {
      const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
      if (!token) throw new Error('MISSING_TOKEN');
      const payload = jwt.verify(token, jwtSecret) as { sub?: string; kind?: string };
      if (!payload.sub || payload.kind === 'refresh') throw new Error('INVALID_TOKEN');
      userId = payload.sub;
    } catch {
      return reply.code(401).send({ error: 'LOGIN_REQUIRED' });
    }

    // Gate de consentimento (Etapa 2 do piloto): sem aceite válido da
    // política atual de captura de áudio, nenhuma sessão é criada — e
    // nenhuma captura começa. O aceite é registrado em
    // POST /api/v1/consent/audio e listado em GET /api/v1/consent.
    const checkConsent = options.checkAudioConsent ?? hasValidAudioConsent;
    if (!(await checkConsent(userId))) {
      return reply.code(403).send({
        error: 'CONSENT_REQUIRED',
        message:
          'Para capturar áudio, aceite a política atual de captura de áudio (POST /api/v1/consent/audio).',
      });
    }

    // Etapa 5 — limites do plano ANTES de criar a sessão de streaming:
    // sessões/mês e minutos de áudio/mês do plano efetivo (free: 5
    // sessões, 30 min). Sem saldo, 402 PLAN_LIMIT_EXCEEDED — o mesmo
    // corpo de POST /api/v1/billing/usage/check.
    const sessionCheck = await checkPlanLimit(userId, 'sessions');
    if (!sessionCheck.allowed) {
      return reply.code(402).send(planLimitExceededBody(sessionCheck));
    }
    const audioCheck = await checkPlanLimit(userId, 'audioMinutes');
    if (!audioCheck.allowed) {
      return reply.code(402).send(planLimitExceededBody(audioCheck));
    }

    const token = jwt.sign({ sub: userId, type: 'stream' }, jwtSecret, { expiresIn: '5m' });
    sessions.set(token, { expires: Date.now() + SESSION_TTL_MS, userId });

    return reply.send(
      sessionResponse.parse({ token, expires_in: Math.round(SESSION_TTL_MS / 1000) }),
    );
  });

  app.get('/v1/stream', { websocket: true }, async (client, req) => {
    const clientKey = getClientKey(req as unknown as { headers: Record<string, string> });
    pruneClosedConnections(clientKey);

    const token = (req.query as { token?: string }).token;
    let userId = '';
    try {
      if (!token) throw new Error('MISSING_TOKEN');
      const payload = jwt.verify(token, jwtSecret) as { sub?: string; type?: string };
      if (!payload.sub || payload.type !== 'stream') throw new Error('INVALID_TOKEN');
      const session = sessions.get(token);
      if (!session || session.expires < Date.now()) throw new Error('SESSION_EXPIRED');
      userId = session.userId;
      sessions.delete(token); // single-use
    } catch {
      client.close(1008, 'Invalid or expired session token');
      return;
    }

    const clientConns = connectionsByClient.get(clientKey) ?? new Set();
    if (clientConns.size >= MAX_CONNECTIONS_PER_CLIENT) {
      client.close(1008, 'Too many connections per client');
      return;
    }
    clientConns.add(client);
    connectionsByClient.set(clientKey, clientConns);

    let totalBytes = 0;
    let lastActivity = Date.now();
    let ended = false;
    // Etapa 5 — os minutos de áudio são registrados uma única vez, no
    // fechamento da sessão (qualquer motivo: stop, close, ociosidade,
    // revogação de consentimento). Medidos dos bytes recebidos.
    let audioUsageRecorded = false;
    let closeTimer: NodeJS.Timeout | null = null;
    // Re-verificação de consentimento (Etapa 2): revogação no meio da
    // sessão encerra com CONSENT_REVOKED (ver o timer no fim do handler).
    let consentTimer: NodeJS.Timeout | null = null;
    const sessionStartMs = Date.now();
    // Início do turno atual: primeiro frame de áudio após o último 'final'.
    // A latência STT do turno é medida a partir daqui, não do início da sessão.
    let turnStartMs: number | null = null;
    let lastOriginalText = '';
    let lastOriginalLang: string | undefined;
    let lastSpeaker: number | undefined;
    let lastConfidence: number | undefined;
    let translationStartMs = 0;
    let lastSttLatencyMs = 0;
    // Sugestão de resposta (Fase 4): contexto do perfil e modo vêm da
    // mensagem 'configure' do cliente; sem ela, contexto vazio e modo
    // 'assist'. `turnSequence` numera os turnos (id do evento answer);
    // `answeredTurns` garante uma única resposta por turno, mesmo que o
    // tradutor re-emita 'final'.
    let sessionContext = '';
    let sessionMode: 'assist' | 'translate' = 'assist';
    // Etapa 4 — nível de cautela da sessão (padrão: strict, o seguro).
    let sessionCaution: CautionLevel = DEFAULT_CAUTION;
    let turnSequence = 0;
    let lastTurnId = 0;
    const answeredTurns = new Set<number>();
    // Erro de start não derruba a sessão: emite erro com código e mantém a
    // sessão aberta (a transcrição parcial já entregue continua disponível).
    let sttReady = false;
    let sttStartFailed = false;
    let translatorReady = false;
    let translatorStartFailed = false;

    const resetIdle = () => {
      lastActivity = Date.now();
      if (closeTimer) clearTimeout(closeTimer);
      closeTimer = setTimeout(() => {
        if (!ended) {
          ended = true;
          if (consentTimer) clearInterval(consentTimer);
          try {
            client.close(1001, 'Idle session timeout');
          } catch {}
          stt.stop();
          void translator.stop();
        }
      }, IDLE_TIMEOUT_MS);
    };
    resetIdle();

    // Gate de consentimento na aceitação da conexão (Etapa 2 do piloto):
    // o aceite pode ter sido revogado nos até 5 minutos entre a emissão
    // do token (POST /v1/session, que já verifica) e a conexão. Sem
    // consentimento válido a conexão é recusada (1008) antes de qualquer
    // captura — nenhum provider é iniciado e nenhum áudio é transcrito.
    // Mensagens que chegam durante a verificação assíncrona (o cliente
    // envia `configure` no onopen) são bufferizadas e repetidas depois;
    // sem o buffer, a verificação as perderia.
    let sessionReady = false;
    const pendingMessages: Array<{ raw: WebSocket.RawData; isBinary: boolean }> = [];
    client.on('message', (raw, isBinary) => {
      if (!sessionReady) {
        pendingMessages.push({ raw, isBinary });
        return;
      }
      handleClientMessage(raw, isBinary);
    });

    const checkConsent = options.checkAudioConsent ?? hasValidAudioConsent;
    if (!(await checkConsent(userId))) {
      ended = true;
      if (closeTimer) clearTimeout(closeTimer);
      clientConns.delete(client);
      if (clientConns.size === 0) connectionsByClient.delete(clientKey);
      try {
        client.close(1008, 'Consent required');
      } catch {}
      return;
    }
    if (client.readyState === WebSocket.CLOSED || client.readyState === WebSocket.CLOSING) {
      ended = true;
      if (closeTimer) clearTimeout(closeTimer);
      clientConns.delete(client);
      if (clientConns.size === 0) connectionsByClient.delete(clientKey);
      return;
    }

    // Etapa 5 — limite de minutos de áudio re-verificado na aceitação da
    // conexão (o token vive até 5 min; o saldo pode ter acabado no
    // intervalo). Sem saldo, a conexão é recusada (1008) antes de
    // qualquer captura — nenhum provider é iniciado.
    const acceptAudioCheck = await checkPlanLimit(userId, 'audioMinutes');
    if (!acceptAudioCheck.allowed) {
      ended = true;
      if (closeTimer) clearTimeout(closeTimer);
      clientConns.delete(client);
      if (clientConns.size === 0) connectionsByClient.delete(clientKey);
      try {
        client.close(1008, 'Plan limit exceeded');
      } catch { /* o cliente já fechou; nada a fazer */ }
      return;
    }

    const send = (obj: unknown) => {
      if (client.readyState === WebSocket.OPEN) {
        client.send(JSON.stringify(streamEventOut.parse(obj)));
      }
    };

    const sttConfig = resolveSttConfig(process.env);
    const stt = (options.createSttProvider ?? createSttProvider)(sttConfig);
    const translationConfig = resolveTranslationConfig(process.env);
    const translator = (options.createTranslationProvider ?? createTranslationProvider)(
      translationConfig,
    );
    const llm: LlmProvider =
      options.createLlmProvider?.() ??
      (process.env.ANTHROPIC_API_KEY ? new AnthropicProvider() : new MockLlm());

    // O provider efetivo desta sessão (diarização só existe com Deepgram).
    const providerSummary = {
      stt: sttConfig.type,
      translation: translationConfig.type,
      diarization: sttConfig.type === 'deepgram',
      demo: sttConfig.type === 'fake' && translationConfig.type === 'demo',
    };

    // Etapa 3 — métricas da sessão (demo = STT/tradução/resposta
    // simulados; as latências do modo demo não valem como reais).
    // Turnos em curso, por id: a tradução e a resposta chegam de forma
    // assíncrona, então o registro do turno só fecha na resposta (ou na
    // tradução, em modo translate). Sem texto — só latências e instantes.
    const sessionMetrics = new SessionMetrics(providerSummary.demo);
    const pendingTurns = new Map<number, TurnLatencies & { turnStartMs: number }>();
    let firstPartialMs: number | null = null;
    const sendSessionMetrics = () => {
      send({ type: 'session_metrics', metrics: sessionMetrics.toReport(), at: Date.now() });
    };

    stt
      .start({ language: sttConfig.language, sampleRate: sttConfig.sampleRate })
      .then(
        () => {
          sttReady = true;
        },
        () => {
          if (!sttStartFailed) {
            sttStartFailed = true;
            sessionMetrics.recordFailure('STT_START_FAILED', 'stt');
            send({
              type: 'error',
              code: 'STT_START_FAILED',
              message:
                'Não foi possível iniciar a transcrição. A sessão continua aberta; a transcrição parcial já entregue permanece disponível.',
              at: Date.now(),
            });
          }
        },
      );

    translator
      .start({ targetLang: translationConfig.targetLang ?? 'en' })
      .then(
        () => {
          translatorReady = true;
        },
        () => {
          if (!translatorStartFailed) {
            translatorStartFailed = true;
            sessionMetrics.recordFailure('TRANSLATION_START_FAILED', 'translation');
            send({
              type: 'error',
              code: 'TRANSLATION_START_FAILED',
              message: 'Não foi possível iniciar a tradução. A transcrição continua funcionando.',
              at: Date.now(),
            });
          }
        },
      );

    const handleSttFinal = async (
      text: string,
      language?: string,
      speaker?: number,
      confidence?: number,
      speakers?: number[],
    ) => {
      resetIdle();
      const now = Date.now();
      const sttLatencyMs = now - (turnStartMs ?? sessionStartMs);
      const turnStart = turnStartMs ?? sessionStartMs;
      turnStartMs = null; // o próximo frame de áudio abre um novo turno
      lastOriginalText = text;
      lastOriginalLang = language;
      lastSpeaker = speaker;
      lastConfidence = confidence;
      lastSttLatencyMs = sttLatencyMs;
      lastTurnId = ++turnSequence;
      pendingTurns.set(lastTurnId, {
        sttLatencyMs,
        turnStartMs: turnStart,
        ...(firstPartialMs !== null && turnStart !== null
          ? { timeToFirstPartialMs: firstPartialMs - turnStart }
          : {}),
      });
      firstPartialMs = null;

      send({
        type: 'final',
        text,
        lang: language,
        speaker,
        confidence,
        speakers,
        at: now,
        sttLatency_ms: sttLatencyMs,
      });

      translationStartMs = Date.now();
      try {
        await translator.sendText(text);
      } catch {
        // translation errors handled via translator 'error' event
      }
    };

    translator.on('final', (e: unknown) => {
      if ((e as { type: string }).type !== 'final') return;
      const ev = e as { type: string; text?: string };
      const translationLatencyMs = Date.now() - translationStartMs;
      const turnId = lastTurnId;
      const pending = pendingTurns.get(turnId);
      if (pending) pending.translationLatencyMs = translationLatencyMs;
      send({
        type: 'translated',
        original: lastOriginalText,
        translated: ev.text,
        lang: lastOriginalLang ? undefined : translationConfig.targetLang,
        speaker: lastSpeaker,
        confidence: lastConfidence,
        sttLatency_ms: lastSttLatencyMs,
        translationLatency_ms: translationLatencyMs,
        totalLatency_ms: lastSttLatencyMs + translationLatencyMs,
        at: Date.now(),
      });

      // Sugestão de resposta (Fase 4): gerada após a tradução, a partir
      // do texto original do turno e do contexto da sessão — o mesmo
      // formato que o console web já consome ({type:'answer', id, text,
      // latency_ms, speaker}). Uma por turno; falha do LLM emite
      // ANSWER_FAILED sem derrubar a sessão nem repetir a tradução.
      if (sessionMode !== 'assist' || !lastOriginalText.trim()) {
        // Sem resposta (modo translate ou turno vazio): o turno fecha
        // aqui, com total = captura → tradução.
        if (pending) {
          pending.totalLatencyMs = lastSttLatencyMs + translationLatencyMs;
          sessionMetrics.recordTurn(pending);
          pendingTurns.delete(turnId);
        }
        return;
      }
      if (answeredTurns.has(turnId)) return;
      answeredTurns.add(turnId);
      const question = lastOriginalText;
      const speaker = lastSpeaker;
      const context = sessionContext;
      const caution = sessionCaution;
      const answerStartMs = Date.now();
      void llm
        .answer(question, context, { caution })
        .then((text) => {
          if (ended) return;
          const answerLatencyMs = Date.now() - answerStartMs;
          const done = pendingTurns.get(turnId);
          if (done) {
            done.answerLatencyMs = answerLatencyMs;
            done.totalLatencyMs = Date.now() - done.turnStartMs;
            sessionMetrics.recordTurn(done);
            pendingTurns.delete(turnId);
          }
          // Etapa 4 — fontes da resposta: trechos do contexto que cobrem
          // a pergunta; sem fonte, `verified` é false e a sugestão (em
          // strict) diz que a informação não está no perfil.
          const sources = groundedSources(question, context);
          const coverage = sources.length > 0 ? ('covered' as const) : ('none' as const);
          send({
            type: 'answer',
            id: turnId,
            text,
            latency_ms: answerLatencyMs,
            answerLatency_ms: answerLatencyMs,
            totalLatency_ms: done?.totalLatencyMs,
            sources,
            coverage,
            verified: coverage === 'covered',
            caution,
            speaker,
            at: Date.now(),
          });
        })
        .catch((err: unknown) => {
          if (ended) return;
          sessionMetrics.recordFailure('ANSWER_FAILED', 'answer');
          const done = pendingTurns.get(turnId);
          if (done) {
            done.totalLatencyMs = Date.now() - done.turnStartMs;
            sessionMetrics.recordTurn(done);
            pendingTurns.delete(turnId);
          }
          send({
            type: 'error',
            code: 'ANSWER_FAILED',
            message:
              err instanceof Error ? err.message : 'Não foi possível gerar a sugestão de resposta.',
            at: Date.now(),
          });
        });
    });

    stt.on('partial', (e: unknown) => {
      if ((e as { type: string }).type === 'partial') {
        resetIdle();
        if (turnStartMs !== null && firstPartialMs === null) firstPartialMs = Date.now();
        const ev = e as {
          type: string;
          text?: string;
          language?: string;
          speaker?: number;
          confidence?: number;
        };
        send({
          type: 'partial',
          text: ev.text,
          lang: ev.language,
          speaker: ev.speaker,
          confidence: ev.confidence,
          at: Date.now(),
          ...(turnStartMs !== null && firstPartialMs !== null
            ? { timeToFirstPartial_ms: firstPartialMs - turnStartMs }
            : {}),
        });
      }
    });

    stt.on('final', (e: unknown) => {
      if ((e as { type: string }).type !== 'final') return;
      const ev = e as {
        type: string;
        text?: string;
        language?: string;
        speaker?: number;
        confidence?: number;
        speakers?: number[];
      };
      void handleSttFinal(ev.text ?? '', ev.language, ev.speaker, ev.confidence, ev.speakers);
    });

    stt.on('error', (e: unknown) => {
      const ev = e as { type?: string; error?: { message?: string; code?: string } };
      if (!sttReady) {
        // Erro durante o start (ex.: Deepgram inacessível): reporta uma
        // única vez como STT_START_FAILED; o catch de start() não repete.
        if (!sttStartFailed) {
          sttStartFailed = true;
          sessionMetrics.recordFailure('STT_START_FAILED', 'stt');
          send({
            type: 'error',
            code: 'STT_START_FAILED',
            message:
              ev.error?.message ??
              'Não foi possível iniciar a transcrição. A sessão continua aberta.',
            at: Date.now(),
          });
        }
        return;
      }
      // Erro em tempo de execução: não derruba a sessão nem descarta o que
      // já foi transcrito; o próximo turno pode transcrever normalmente.
      // Etapa 3: a falha entra no contador da sessão (relatório exportável).
      sessionMetrics.recordFailure('STT_PROVIDER_ERROR', 'stt');
      send({
        type: 'error',
        code: 'STT_PROVIDER_ERROR',
        message: ev.error?.message,
        at: Date.now(),
      });
    });

    translator.on('error', (e: unknown) => {
      const ev = e as { type?: string; error?: { message?: string; code?: string } };
      if (!translatorReady) {
        if (!translatorStartFailed) {
          translatorStartFailed = true;
          sessionMetrics.recordFailure('TRANSLATION_START_FAILED', 'translation');
          send({
            type: 'error',
            code: 'TRANSLATION_START_FAILED',
            message:
              ev.error?.message ??
              'Não foi possível iniciar a tradução. A transcrição continua funcionando.',
            at: Date.now(),
          });
        }
        return;
      }
      sessionMetrics.recordFailure('TRANSLATION_PROVIDER_ERROR', 'translation');
      send({
        type: 'error',
        code: 'TRANSLATION_PROVIDER_ERROR',
        message: ev.error?.message,
        at: Date.now(),
      });
    });

    send({ type: 'audio_ready', sample_rate: 16000, provider: providerSummary, at: Date.now() });

    // Handler das mensagens do cliente (registrado no início do handler
    // via buffer — ver o comentário do gate de consentimento acima).
    const handleClientMessage = (raw: WebSocket.RawData, isBinary: boolean) => {
      resetIdle();
      if (ended) return;
      const buf: Buffer = Buffer.isBuffer(raw) ? raw : Buffer.from(raw as unknown as ArrayBuffer);
      if (isBinary) {
        if (buf.length > MAX_FRAME_BYTES) {
          // Etapa 3: o frame descartado entra no contador de áudio perdido.
          sessionMetrics.recordDroppedFrame(buf.length, 'frame-too-large');
          client.close(1009, 'Frame too large');
          return;
        }
        if (buf.length % 2 !== 0) {
          sessionMetrics.recordDroppedFrame(buf.length, 'invalid-audio-frame');
          client.close(1009, 'Invalid audio frame');
          return;
        }
        totalBytes += buf.length;
        if (totalBytes > MAX_TOTAL_BYTES) {
          sessionMetrics.recordDroppedFrame(buf.length, 'audio-quota-exceeded');
          client.close(1009, 'Audio quota exceeded');
          return;
        }
        sessionMetrics.recordFrame(buf.length);
        if (turnStartMs === null) turnStartMs = Date.now();
        // O Buffer entregue pelo ws pode ser uma fatia com byteOffset
        // ímpar (ex.: após um frame de texto como 'configure'); o
        // Int16Array exige offset par — copia para um buffer alinhado.
        stt.sendAudio(new Int16Array(new Uint8Array(buf).buffer), 16000);
        return;
      }
      try {
        const d = streamMessageIn.parse(JSON.parse(raw.toString()));
        if (d.type === 'configure') {
          // Contexto do perfil e modo da sessão, usados pela sugestão de
          // resposta (answer). Sem 'configure', valem os padrões.
          if (d.context !== undefined) sessionContext = d.context;
          if (d.mode !== undefined) sessionMode = d.mode;
          if (d.caution !== undefined) sessionCaution = parseCaution(d.caution);
          return;
        }
        if (d.type === 'metrics') {
          // Etapa 3: o cliente pede o relatório da sessão até aqui
          // (exportável; sem transcrição, tradução ou áudio).
          sendSessionMetrics();
          return;
        }
        if (d.type === 'stop' && !ended) {
          ended = true;
          if (closeTimer) clearTimeout(closeTimer);
          if (consentTimer) clearInterval(consentTimer);
          // Turnos sem resposta até aqui entram no relatório com o que
          // têm (STT/tradução), para o total não sumir no `stop`.
          for (const [, pending] of pendingTurns) {
            if (pending.totalLatencyMs === undefined) {
              pending.totalLatencyMs = Date.now() - pending.turnStartMs;
            }
            sessionMetrics.recordTurn(pending);
          }
          pendingTurns.clear();
          sendSessionMetrics();
          stt.stop();
          void translator.stop();
          client.close(1000, 'Stop requested');
        }
      } catch {
        // ignore malformed text messages
      }
    };

    client.on('close', () => {
      if (closeTimer) clearTimeout(closeTimer);
      if (consentTimer) clearInterval(consentTimer);
      ended = true;
      clientConns.delete(client);
      if (clientConns.size === 0) connectionsByClient.delete(clientKey);
      // Etapa 5 — registra os minutos de áudio medidos (0 bytes = nada
      // registrado). Falha de registro não derruba o fechamento.
      if (!audioUsageRecorded) {
        audioUsageRecorded = true;
        void recordAudioMinutes(userId, totalBytes).catch((err) =>
          app.log.warn({ err }, 'falha ao registrar minutos de áudio da sessão'),
        );
      }
      stt.stop();
      void translator.stop();
    });

    // Re-verificação periódica de consentimento (Etapa 2): se o aceite
    // for revogado no meio da sessão, ela é encerrada com evento claro
    // (CONSENT_REVOKED) em vez de seguir capturando sem consentimento.
    // O timer não segura o processo sozinho (unref) e é limpo no stop,
    // no close e no timeout de ociosidade.
    consentTimer = setInterval(
      () => {
        if (ended) return;
        void checkConsent(userId).then((ok) => {
          if (ok || ended) return;
          ended = true;
          if (consentTimer) clearInterval(consentTimer);
          send({
            type: 'error',
            code: 'CONSENT_REVOKED',
            message:
              'O consentimento de captura de áudio foi revogado. A sessão foi encerrada e os dados locais da sessão foram descartados.',
            at: Date.now(),
          });
          try {
            client.close(1008, 'Consent revoked');
          } catch {}
          stt.stop();
          void translator.stop();
        });
      },
      options.consentRecheckMs ?? 10_000,
    );
    if (typeof consentTimer.unref === 'function') consentTimer.unref();

    // A sessão está pronta: repetir as mensagens bufferizadas durante a
    // verificação de consentimento (ex.: o `configure` do onopen).
    sessionReady = true;
    for (const m of pendingMessages.splice(0)) handleClientMessage(m.raw, m.isBinary);
  });
}
