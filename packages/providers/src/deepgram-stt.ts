import type {
  SttEvent,
  SttEventHandler,
  SttEventKind,
  SttProvider,
  SttProviderOptions,
} from './interfaces.js';
import { SimpleEventEmitter } from './event-emitter.js';

export const DEEPGRAM_CONNECT_TIMEOUT_MS = 10_000;
export const DEEPGRAM_MAX_RETRIES = 3;
export const DEEPGRAM_KEEPALIVE_MS = 10_000;

export type DeepgramErrorCode =
  | 'DEEPGRAM_AUTH_FAILED'
  | 'DEEPGRAM_CREDITS_REQUIRED'
  | 'DEEPGRAM_RATE_LIMIT'
  | 'DEEPGRAM_CONNECTION_FAILED'
  | 'DEEPGRAM_ERROR';

export class DeepgramError extends Error {
  readonly code: DeepgramErrorCode;
  readonly retryable: boolean;
  readonly status?: number;

  constructor(message: string, code: DeepgramErrorCode, retryable: boolean, status?: number) {
    super(message);
    this.name = 'DeepgramError';
    this.code = code;
    this.retryable = retryable;
    this.status = status;
  }
}

/** Códigos de fechamento do WebSocket do Deepgram mapeados para erro + retry. */
function errorFromCloseCode(code?: number, reason?: string): DeepgramError {
  const suffix = reason ? `: ${reason}` : '';
  switch (code) {
    case 4001:
    case 4003:
    case 1008:
      return new DeepgramError(
        `Deepgram recusou a conexão (código ${code}): chave inválida ou sem permissão${suffix}`,
        'DEEPGRAM_AUTH_FAILED',
        false,
        401,
      );
    case 4002:
      return new DeepgramError(
        `Deepgram recusou a conexão (código ${code}): créditos insuficientes${suffix}`,
        'DEEPGRAM_CREDITS_REQUIRED',
        false,
        402,
      );
    case 4008:
    case 4029:
      return new DeepgramError(
        `Deepgram limitou a taxa de requisições (código ${code})${suffix}`,
        'DEEPGRAM_RATE_LIMIT',
        true,
        429,
      );
    default:
      return new DeepgramError(
        `Conexão com o Deepgram fechada (código ${code ?? 'desconhecido'})${suffix}`,
        'DEEPGRAM_CONNECTION_FAILED',
        true,
      );
  }
}

/** Mensagens de erro JSON do Deepgram ({ type: 'Error', err_code }). */
function errorFromDeepgramMessage(data: {
  err_code?: string;
  description?: string;
}): DeepgramError | null {
  const code = data.err_code ?? '';
  const desc = data.description ? `: ${data.description}` : '';
  if (code === 'INVALID_AUTH' || code === 'NOT_AUTHORIZED') {
    return new DeepgramError(
      `Deepgram: autenticação inválida${desc}`,
      'DEEPGRAM_AUTH_FAILED',
      false,
      401,
    );
  }
  if (code === 'INSUFFICIENT_CREDITS' || code === 'PAYMENT_REQUIRED') {
    return new DeepgramError(
      `Deepgram: créditos insuficientes${desc}`,
      'DEEPGRAM_CREDITS_REQUIRED',
      false,
      402,
    );
  }
  if (code === 'RATE_LIMIT_EXCEEDED' || code === 'TOO_MANY_REQUESTS') {
    return new DeepgramError(
      `Deepgram: rate limit${desc}`,
      'DEEPGRAM_RATE_LIMIT',
      true,
      429,
    );
  }
  return null;
}

interface DeepgramWord {
  speaker?: number;
  word?: string;
}

interface DeepgramAlternative {
  transcript?: string;
  confidence?: number;
  words?: DeepgramWord[];
}

function parseSpeakers(words?: DeepgramWord[]): { speakers?: number[]; speaker?: number } {
  if (!words || words.length === 0) return {};
  const counts = new Map<number, number>();
  for (const word of words) {
    if (typeof word.speaker === 'number') {
      counts.set(word.speaker, (counts.get(word.speaker) ?? 0) + 1);
    }
  }
  if (counts.size === 0) return {};
  const speakers = [...counts.keys()].sort((a, b) => a - b);
  let speaker = speakers[0];
  let max = 0;
  for (const [s, count] of counts) {
    if (count > max) {
      max = count;
      speaker = s;
    }
  }
  return { speakers, speaker };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface DeepgramSttOptions {
  apiKey?: string;
  language?: string;
  sampleRate?: number;
  model?: string;
  /** Timeout de conexão do WebSocket (ms). Padrão 10s. */
  connectTimeoutMs?: number;
  /** Atraso base do backoff exponencial entre tentativas (ms). Padrão 500. */
  retryDelayMs?: number;
  /** Tentativas de reconexão após a primeira falha. Padrão 3. */
  maxRetries?: number;
  /** Intervalo do keepalive (ms). Padrão 10s. */
  keepAliveMs?: number;
}

export class DeepgramSttProvider implements SttProvider {
  private emitter = new SimpleEventEmitter();
  private ws?: WebSocket;
  private started = false;
  private stopping = false;
  private reconnecting = false;
  private closeEmitted = false;
  private keepAliveTimer: ReturnType<typeof setInterval> | null = null;
  private readonly apiKey: string;
  private readonly language: string;
  private readonly sampleRate: number;
  private readonly model: string;
  private readonly connectTimeoutMs: number;
  private readonly retryDelayMs: number;
  private readonly maxRetries: number;
  private readonly keepAliveMs: number;

  constructor(options: DeepgramSttOptions = {}) {
    this.apiKey = options.apiKey?.trim() || process.env.DEEPGRAM_API_KEY?.trim() || '';
    this.language = options.language ?? 'pt-BR';
    this.sampleRate = options.sampleRate ?? 16000;
    this.model = options.model?.trim() || process.env.DEEPGRAM_MODEL?.trim() || 'nova-3';
    this.connectTimeoutMs = options.connectTimeoutMs ?? DEEPGRAM_CONNECT_TIMEOUT_MS;
    this.retryDelayMs = options.retryDelayMs ?? 500;
    this.maxRetries = options.maxRetries ?? DEEPGRAM_MAX_RETRIES;
    this.keepAliveMs = options.keepAliveMs ?? DEEPGRAM_KEEPALIVE_MS;
  }

  async start(_options?: SttProviderOptions): Promise<void> {
    if (this.started) return;
    if (!this.apiKey) {
      throw new Error(
        'DEEPGRAM_API_KEY não configurada. Defina a variável de ambiente ou passe apiKey.',
      );
    }
    this.stopping = false;
    this.closeEmitted = false;

    let lastError: DeepgramError | undefined;
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      if (this.stopping) {
        throw new DeepgramError('Deepgram: start cancelado por stop()', 'DEEPGRAM_ERROR', false);
      }
      try {
        this.ws = await this.connectOnce();
        this.started = true;
        this.startKeepAlive();
        return;
      } catch (e) {
        lastError =
          e instanceof DeepgramError
            ? e
            : new DeepgramError(
                e instanceof Error ? e.message : String(e),
                'DEEPGRAM_CONNECTION_FAILED',
                true,
              );
        // Nunca retenta erro de autenticação/créditos.
        if (!lastError.retryable || attempt === this.maxRetries) break;
        await sleep(Math.min(this.retryDelayMs * 2 ** attempt, 8000));
      }
    }
    const error = lastError ?? new DeepgramError('Falha ao conectar ao Deepgram', 'DEEPGRAM_ERROR', false);
    this.emitError(error);
    throw error;
  }

  /** Uma tentativa de conexão; resolve quando o socket abre, rejeita com erro mapeado. */
  private connectOnce(): Promise<WebSocket> {
    const params = new URLSearchParams({
      model: this.model,
      encoding: 'linear16',
      sample_rate: String(this.sampleRate),
      channels: '1',
      language: this.language,
      interim_results: 'true',
      punctuate: 'true',
      smart_format: 'true',
      diarize: 'true',
      endpointing: '300',
      utterance_end_ms: '1000',
    });
    const url = `wss://api.deepgram.com/v1/listen?${params}`;

    const ws = new WebSocket(url, {
      headers: { Authorization: `Token ${this.apiKey}` },
    } as unknown as string[]);
    ws.binaryType = 'arraybuffer';
    ws.onmessage = (event: MessageEvent) => this.handleMessage(event);

    return new Promise<WebSocket>((resolve, reject) => {
      let settled = false;
      let errorFallbackTimer: ReturnType<typeof setTimeout> | null = null;
      const timeout = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          ws.close();
        } catch {
          // socket já fechado
        }
        reject(
          new DeepgramError(
            `Timeout conectando ao Deepgram (${this.connectTimeoutMs}ms)`,
            'DEEPGRAM_CONNECTION_FAILED',
            true,
          ),
        );
      }, this.connectTimeoutMs);

      const fail = (error: DeepgramError) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        if (errorFallbackTimer) clearTimeout(errorFallbackTimer);
        reject(error);
      };

      ws.onopen = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        if (errorFallbackTimer) clearTimeout(errorFallbackTimer);
        ws.onclose = (event: CloseEvent) => this.handleClose(event);
        ws.onerror = () => this.handleSocketError();
        resolve(ws);
      };

      // onerror geralmente é seguido de onclose com o código real; aguarda o
      // fechamento para mapear o erro, com fallback caso ele não chegue.
      ws.onerror = () => {
        if (settled || errorFallbackTimer) return;
        errorFallbackTimer = setTimeout(() => {
          fail(
            new DeepgramError('Falha ao conectar ao Deepgram', 'DEEPGRAM_CONNECTION_FAILED', true),
          );
        }, 1000);
      };

      ws.onclose = (event: CloseEvent) => {
        fail(errorFromCloseCode(event.code, event.reason));
      };
    });
  }

  private handleMessage(event: MessageEvent): void {
    try {
      const data = JSON.parse(event.data as string) as unknown;
      if (!data || typeof data !== 'object') return;

      if ((data as { type?: string }).type === 'Error') {
        const mapped = errorFromDeepgramMessage(
          data as { err_code?: string; description?: string },
        );
        const error =
          mapped ??
          new DeepgramError(
            `Deepgram: ${(data as { description?: string }).description ?? 'erro desconhecido'}`,
            'DEEPGRAM_ERROR',
            false,
          );
        this.emitError(error);
        if (!error.retryable) {
          // Auth/créditos: não adianta reconectar; encerra.
          this.started = false;
          this.stopKeepAlive();
          try {
            this.ws?.close();
          } catch {
            // ignora
          }
        }
        return;
      }

      if (!('is_final' in data)) return; // Metadata e outros: ignora.
      const isFinal = (data as { is_final?: boolean }).is_final === true;
      const channel = (data as { channel?: { alternatives?: DeepgramAlternative[] } }).channel;
      const alternative = channel?.alternatives?.[0];
      const transcript = alternative?.transcript ?? '';
      if (!transcript) return;
      const { speakers, speaker } = parseSpeakers(alternative?.words);
      const confidence =
        typeof alternative?.confidence === 'number' ? alternative.confidence : undefined;
      if (isFinal) {
        this.emitter.emit('final', {
          type: 'final',
          text: transcript,
          isFinal: true,
          language: this.language,
          speaker,
          speakers,
          confidence,
        } satisfies SttEvent);
      } else {
        this.emitter.emit('partial', {
          type: 'partial',
          text: transcript,
          stability: 1,
          speaker,
        } satisfies SttEvent);
      }
    } catch {
      // ignora mensagens malformadas
    }
  }

  private handleSocketError(): void {
    this.emitError(
      new DeepgramError('Deepgram WebSocket error', 'DEEPGRAM_CONNECTION_FAILED', true),
    );
  }

  private handleClose(event: CloseEvent): void {
    this.stopKeepAlive();
    this.ws = undefined;
    if (this.stopping || !this.started) {
      this.started = false;
      this.emitCloseOnce(event.code, event.reason);
      return;
    }
    const error = errorFromCloseCode(event.code, event.reason);
    if (!error.retryable) {
      this.started = false;
      this.emitError(error);
      this.emitCloseOnce(event.code, event.reason);
      return;
    }
    // Fechamento transitório após o start: reconecta em background.
    void this.reconnectInBackground();
  }

  private async reconnectInBackground(): Promise<void> {
    if (this.reconnecting || this.stopping || !this.started) return;
    this.reconnecting = true;
    try {
      for (let attempt = 0; attempt < this.maxRetries; attempt++) {
        if (this.stopping || !this.started) return;
        await sleep(Math.min(this.retryDelayMs * 2 ** attempt, 8000));
        if (this.stopping || !this.started) return;
        try {
          this.ws = await this.connectOnce();
          this.startKeepAlive();
          return;
        } catch (e) {
          const error =
            e instanceof DeepgramError
              ? e
              : new DeepgramError(String(e), 'DEEPGRAM_CONNECTION_FAILED', true);
          if (!error.retryable) {
            this.started = false;
            this.emitError(error);
            this.emitCloseOnce();
            return;
          }
          if (attempt === this.maxRetries - 1) {
            this.started = false;
            this.emitError(error);
            this.emitCloseOnce();
          }
        }
      }
    } finally {
      this.reconnecting = false;
    }
  }

  private startKeepAlive(): void {
    this.stopKeepAlive();
    this.keepAliveTimer = setInterval(() => {
      try {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify({ type: 'KeepAlive' }));
        }
      } catch {
        // keepalive nunca deve quebrar o provider
      }
    }, this.keepAliveMs);
    // Não segura o processo / os testes só por causa do keepalive.
    (this.keepAliveTimer as unknown as { unref?: () => void }).unref?.();
  }

  private stopKeepAlive(): void {
    if (this.keepAliveTimer) {
      clearInterval(this.keepAliveTimer);
      this.keepAliveTimer = null;
    }
  }

  private emitError(error: DeepgramError): void {
    this.emitter.emit('error', {
      type: 'error',
      error: { message: error.message, code: error.code },
    } satisfies SttEvent);
  }

  private emitCloseOnce(code?: number, reason?: string): void {
    if (this.closeEmitted) return;
    this.closeEmitted = true;
    this.emitter.emit('close', { type: 'close', code, reason } satisfies SttEvent);
  }

  sendAudio(pcm16: Int16Array, _sampleRate: number): void {
    // Descarta com segurança quando não conectado — nunca lança.
    if (!this.started || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(pcm16);
    } catch {
      // ignora: áudio descartado
    }
  }

  async stop(): Promise<void> {
    if (!this.started && !this.ws) return; // idempotente
    if (this.stopping) return;
    this.stopping = true;
    this.started = false;
    this.stopKeepAlive();
    const ws = this.ws;
    this.ws = undefined;
    try {
      ws?.close();
    } catch {
      // ignora
    }
    this.emitCloseOnce();
    this.emitter.removeAllListeners();
  }

  on(kind: SttEventKind, handler: SttEventHandler): void {
    this.emitter.on(kind, handler as unknown as (event: unknown) => void);
  }

  off(kind: SttEventKind, handler: SttEventHandler): void {
    this.emitter.off(kind, handler as unknown as (event: unknown) => void);
  }
}
