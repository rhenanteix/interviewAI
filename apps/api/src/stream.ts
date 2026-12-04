import type { FastifyInstance } from 'fastify';
import WebSocket from 'ws';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { createSttProvider, createTranslationProvider, resolveSttConfig, resolveTranslationConfig } from '@interviewia/providers';
import { MockLlm } from './pipeline.js';
import type { LlmProvider } from './pipeline.js';
import { AnthropicProvider } from './provider.js';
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
  type: z.enum(['configure', 'stop']),
  target_lang: z.enum(['pt-BR', 'en', 'es']).optional(),
  context: z.string().max(12000).optional(),
  // Modo da sessão: 'assist' (tradução + sugestão de resposta) é o padrão;
  // 'translate' desliga a sugestão (só tradução). A extensão e o console
  // web usam o padrão quando não enviam 'configure'.
  mode: z.enum(['assist', 'translate']).optional(),
});

export const streamEventOut = z.object({
  type: z.enum(['partial', 'final', 'error', 'audio_ready', 'audio_closed', 'translated', 'answer']),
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
    const token = jwt.sign({ sub: userId, type: 'stream' }, jwtSecret, { expiresIn: '5m' });
    sessions.set(token, { expires: Date.now() + SESSION_TTL_MS, userId });

    return reply.send(
      sessionResponse.parse({ token, expires_in: Math.round(SESSION_TTL_MS / 1000) }),
    );
  });

  app.get('/v1/stream', { websocket: true }, (client, req) => {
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
    let closeTimer: NodeJS.Timeout | null = null;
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
          try {
            client.close(1001, 'Idle session timeout');
          } catch {}
          stt.stop();
          void translator.stop();
        }
      }, IDLE_TIMEOUT_MS);
    };
    resetIdle();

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

    stt
      .start({ language: sttConfig.language, sampleRate: sttConfig.sampleRate })
      .then(
        () => {
          sttReady = true;
        },
        () => {
          if (!sttStartFailed) {
            sttStartFailed = true;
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
      turnStartMs = null; // o próximo frame de áudio abre um novo turno
      lastOriginalText = text;
      lastOriginalLang = language;
      lastSpeaker = speaker;
      lastConfidence = confidence;
      lastSttLatencyMs = sttLatencyMs;
      lastTurnId = ++turnSequence;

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
      if (sessionMode !== 'assist' || !lastOriginalText.trim()) return;
      const turnId = lastTurnId;
      if (answeredTurns.has(turnId)) return;
      answeredTurns.add(turnId);
      const question = lastOriginalText;
      const speaker = lastSpeaker;
      const context = sessionContext;
      const answerStartMs = Date.now();
      void llm
        .answer(question, context)
        .then((text) => {
          if (ended) return;
          send({
            type: 'answer',
            id: turnId,
            text,
            latency_ms: Date.now() - answerStartMs,
            speaker,
            at: Date.now(),
          });
        })
        .catch((err: unknown) => {
          if (ended) return;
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
      send({
        type: 'error',
        code: 'TRANSLATION_PROVIDER_ERROR',
        message: ev.error?.message,
        at: Date.now(),
      });
    });

    send({ type: 'audio_ready', sample_rate: 16000, provider: providerSummary, at: Date.now() });

    client.on('message', (raw, isBinary) => {
      resetIdle();
      if (ended) return;
      const buf: Buffer = Buffer.isBuffer(raw) ? raw : Buffer.from(raw as unknown as ArrayBuffer);
      if (isBinary) {
        if (buf.length > MAX_FRAME_BYTES) {
          client.close(1009, 'Frame too large');
          return;
        }
        if (buf.length % 2 !== 0) {
          client.close(1009, 'Invalid audio frame');
          return;
        }
        totalBytes += buf.length;
        if (totalBytes > MAX_TOTAL_BYTES) {
          client.close(1009, 'Audio quota exceeded');
          return;
        }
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
          return;
        }
        if (d.type === 'stop' && !ended) {
          ended = true;
          if (closeTimer) clearTimeout(closeTimer);
          stt.stop();
          void translator.stop();
          client.close(1000, 'Stop requested');
        }
      } catch {
        // ignore malformed text messages
      }
    });

    client.on('close', () => {
      if (closeTimer) clearTimeout(closeTimer);
      ended = true;
      clientConns.delete(client);
      if (clientConns.size === 0) connectionsByClient.delete(clientKey);
      stt.stop();
      void translator.stop();
    });
  });
}
