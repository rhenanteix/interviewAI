import type { Lang } from './lang.js';
import type {
  TranslationEvent,
  TranslationEventHandler,
  TranslationEventKind,
  TranslationOptions,
  TranslationProvider,
} from './interfaces.js';
import { SimpleEventEmitter } from './event-emitter.js';

export const ANTHROPIC_TIMEOUT_MS = 15_000;
export const ANTHROPIC_MAX_RETRIES = 2;

export type AnthropicErrorCode =
  | 'ANTHROPIC_AUTH_FAILED'
  | 'ANTHROPIC_CREDITS_REQUIRED'
  | 'ANTHROPIC_RATE_LIMIT'
  | 'ANTHROPIC_MODEL_UNAVAILABLE'
  | 'TRANSLATION_FAILED';

export class AnthropicTranslationError extends Error {
  readonly code: AnthropicErrorCode;
  readonly retryable: boolean;
  readonly status?: number;

  constructor(message: string, code: AnthropicErrorCode, retryable: boolean, status?: number) {
    super(message);
    this.name = 'AnthropicTranslationError';
    this.code = code;
    this.retryable = retryable;
    this.status = status;
  }
}

function errorFromStatus(status: number, body?: string): AnthropicTranslationError {
  if (status === 401 || status === 403) {
    return new AnthropicTranslationError(
      `Anthropic: autenticação falhou (HTTP ${status})`,
      'ANTHROPIC_AUTH_FAILED',
      false,
      status,
    );
  }
  if (status === 402) {
    return new AnthropicTranslationError(
      'Anthropic: créditos insuficientes (HTTP 402)',
      'ANTHROPIC_CREDITS_REQUIRED',
      false,
      status,
    );
  }
  if (status === 429) {
    return new AnthropicTranslationError(
      'Anthropic: rate limit (HTTP 429)',
      'ANTHROPIC_RATE_LIMIT',
      true,
      status,
    );
  }
  if (status === 400 || status === 404) {
    return new AnthropicTranslationError(
      `Anthropic: modelo indisponível ou requisição inválida (HTTP ${status})${body ? `: ${body.slice(0, 200)}` : ''}`,
      'ANTHROPIC_MODEL_UNAVAILABLE',
      false,
      status,
    );
  }
  if (status >= 500) {
    return new AnthropicTranslationError(
      `Anthropic: erro do servidor (HTTP ${status})`,
      'TRANSLATION_FAILED',
      true,
      status,
    );
  }
  return new AnthropicTranslationError(
    `Anthropic HTTP ${status}`,
    'TRANSLATION_FAILED',
    false,
    status,
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface AnthropicTranslationOptions {
  apiKey?: string;
  model?: string;
  /** Timeout por requisição (ms). Padrão 15s. */
  timeoutMs?: number;
  /** Atraso base do backoff exponencial entre retries (ms). Padrão 500. */
  retryDelayMs?: number;
  /** Retries após a primeira tentativa (só 429/5xx). Padrão 2. */
  maxRetries?: number;
}

export class AnthropicTranslationProvider implements TranslationProvider {
  private emitter = new SimpleEventEmitter();
  private started = false;
  private readonly apiKey: string;
  private readonly model: string;
  private readonly timeoutMs: number;
  private readonly retryDelayMs: number;
  private readonly maxRetries: number;
  private options: TranslationOptions = { targetLang: 'en' };

  constructor(opts: AnthropicTranslationOptions = {}) {
    this.apiKey = opts.apiKey?.trim() || process.env.ANTHROPIC_API_KEY?.trim() || '';
    // Modelo validado via env ANTHROPIC_MODEL (vazio = padrão).
    this.model =
      opts.model?.trim() || process.env.ANTHROPIC_MODEL?.trim() || 'claude-haiku-4-5-20251001';
    this.timeoutMs = opts.timeoutMs ?? ANTHROPIC_TIMEOUT_MS;
    this.retryDelayMs = opts.retryDelayMs ?? 500;
    this.maxRetries = opts.maxRetries ?? ANTHROPIC_MAX_RETRIES;
  }

  async start(opts?: TranslationOptions): Promise<void> {
    if (this.started) return;
    if (!this.apiKey) {
      throw new Error(
        'ANTHROPIC_API_KEY não configurada. Defina a variável de ambiente ou passe apiKey.',
      );
    }
    this.started = true;
    this.options = opts ?? { targetLang: 'en' };
  }

  async sendText(texto: string): Promise<void> {
    if (!this.started) return;
    if (!texto.trim()) return;
    const { targetLang, sourceLang } = this.options;
    // Atalho same-language: sem chamada de rede.
    if (sourceLang && sourceLang === targetLang) {
      this.emitter.emit('final', { type: 'final', text: texto });
      return;
    }
    try {
      const traduzido = await this.traduzir(texto, targetLang);
      this.emitter.emit('final', { type: 'final', text: traduzido });
    } catch (e) {
      const error =
        e instanceof AnthropicTranslationError
          ? e
          : new AnthropicTranslationError(
              e instanceof Error ? e.message : String(e),
              'TRANSLATION_FAILED',
              false,
            );
      this.emitter.emit('error', {
        type: 'error',
        error: { message: error.message, code: error.code },
      });
    }
  }

  private async traduzir(texto: string, alvo: Lang): Promise<string> {
    const system = `Traduza com precisão para ${alvo}. Preserve números, nomes e termos técnicos. Retorne apenas a tradução, sem aspas ou comentários adicionais.`;
    let lastError: AnthropicTranslationError | undefined;

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      try {
        const res = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: {
            'x-api-key': this.apiKey,
            'anthropic-version': '2023-06-01',
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            model: this.model,
            max_tokens: 512,
            system,
            messages: [{ role: 'user', content: texto }],
          }),
          signal: controller.signal,
        });
        if (!res.ok) {
          let body: string | undefined;
          try {
            body = await res.text();
          } catch {
            body = undefined;
          }
          throw errorFromStatus(res.status, body);
        }
        const data = (await res.json()) as { content?: Array<{ type?: string; text?: string }> };
        return (
          data.content
            ?.filter((x) => x.type === 'text')
            .map((x) => x.text || '')
            .join('') || texto
        );
      } catch (e) {
        if (e instanceof AnthropicTranslationError) {
          lastError = e;
          // Retry só para 429/5xx (retryable).
          if (!e.retryable || attempt === this.maxRetries) throw e;
        } else if (e instanceof Error && e.name === 'AbortError') {
          lastError = new AnthropicTranslationError(
            `Anthropic: timeout após ${this.timeoutMs}ms`,
            'TRANSLATION_FAILED',
            false,
          );
          throw lastError;
        } else {
          // Erro de rede: transitório, 1 retry dentro do limite.
          lastError = new AnthropicTranslationError(
            e instanceof Error ? e.message : String(e),
            'TRANSLATION_FAILED',
            true,
          );
          if (attempt === this.maxRetries) throw lastError;
        }
        await sleep(Math.min(this.retryDelayMs * 2 ** attempt, 8000));
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastError ?? new AnthropicTranslationError('Falha na tradução', 'TRANSLATION_FAILED', false);
  }

  async stop(): Promise<void> {
    this.started = false;
    this.emitter.emit('close', { type: 'close' });
    this.emitter.removeAllListeners();
  }

  on(kind: TranslationEventKind, handler: TranslationEventHandler): void {
    this.emitter.on(kind, handler as unknown as (event: unknown) => void);
  }

  off(kind: TranslationEventKind, handler: TranslationEventHandler): void {
    this.emitter.off(kind, handler as unknown as (event: unknown) => void);
  }
}
