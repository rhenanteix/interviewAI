import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import { AnthropicTranslationProvider } from './anthropic-translation.js';
import type { TranslationOptions } from './interfaces.js';

type FetchMock = ReturnType<typeof vi.fn>;

function respostaOk(texto: string) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ content: [{ type: 'text', text: texto }] }),
    text: async () => texto,
  };
}

function respostaErro(status: number, body = '') {
  return {
    ok: false,
    status,
    json: async () => ({ error: { message: body } }),
    text: async () => body,
  };
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => respostaOk('Hello')));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function criarProvider(opcoes: { timeoutMs?: number; retryDelayMs?: number } = {}) {
  return new AnthropicTranslationProvider({
    apiKey: 'sk-test',
    retryDelayMs: 1,
    ...opcoes,
  });
}

async function enviar(
  provider: AnthropicTranslationProvider,
  texto: string,
  opts: TranslationOptions = { targetLang: 'en' },
): Promise<{ finais: string[]; erros: Array<{ message: string; code?: string }> }> {
  const finais: string[] = [];
  const erros: Array<{ message: string; code?: string }> = [];
  provider.on('final', (e) => {
    if (e.type === 'final') finais.push(e.text);
  });
  provider.on('error', (e) => {
    if (e.type === 'error') erros.push(e.error);
  });
  await provider.start(opts);
  await provider.sendText(texto);
  await provider.stop();
  return { finais, erros };
}

describe('AnthropicTranslationProvider (sem rede real)', () => {
  it('erro sem chave: start rejeita', async () => {
    const provider = new AnthropicTranslationProvider({ apiKey: '' });
    await expect(provider.start()).rejects.toThrow(/ANTHROPIC_API_KEY/);
  });

  it('traduz com sucesso e emite final', async () => {
    const provider = criarProvider();
    const { finais, erros } = await enviar(provider, 'Olá mundo', {
      targetLang: 'en',
      sourceLang: 'pt-BR',
    });
    expect(finais).toEqual(['Hello']);
    expect(erros).toHaveLength(0);
  });

  it('atalho same-language: não chama a rede', async () => {
    const fetchMock = fetch as unknown as FetchMock;
    const provider = criarProvider();
    const { finais } = await enviar(provider, 'mesmo idioma', {
      targetLang: 'pt-BR',
      sourceLang: 'pt-BR',
    });
    expect(finais).toEqual(['mesmo idioma']);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('retry em 429 e sucesso na 2ª tentativa', async () => {
    const fetchMock = vi.fn();
    fetchMock.mockResolvedValueOnce(respostaErro(429, 'rate limited'));
    fetchMock.mockResolvedValueOnce(respostaOk('Hello retry'));
    vi.stubGlobal('fetch', fetchMock);
    const provider = criarProvider();
    const { finais, erros } = await enviar(provider, 'Olá');
    expect(finais).toEqual(['Hello retry']);
    expect(erros).toHaveLength(0);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('retry em 500 e sucesso na 2ª tentativa', async () => {
    const fetchMock = vi.fn();
    fetchMock.mockResolvedValueOnce(respostaErro(500));
    fetchMock.mockResolvedValueOnce(respostaOk('Hello 500'));
    vi.stubGlobal('fetch', fetchMock);
    const provider = criarProvider();
    const { finais } = await enviar(provider, 'Olá');
    expect(finais).toEqual(['Hello 500']);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('retry em erro de rede e sucesso na 2ª tentativa', async () => {
    const fetchMock = vi.fn();
    fetchMock.mockRejectedValueOnce(new Error('fetch failed'));
    fetchMock.mockResolvedValueOnce(respostaOk('Hello net'));
    vi.stubGlobal('fetch', fetchMock);
    const provider = criarProvider();
    const { finais } = await enviar(provider, 'Olá');
    expect(finais).toEqual(['Hello net']);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('401 -> ANTHROPIC_AUTH_FAILED sem retry', async () => {
    const fetchMock = vi.fn(async () => respostaErro(401, 'invalid api key'));
    vi.stubGlobal('fetch', fetchMock);
    const provider = criarProvider();
    const { finais, erros } = await enviar(provider, 'Olá');
    expect(finais).toHaveLength(0);
    expect(erros).toHaveLength(1);
    expect(erros[0].code).toBe('ANTHROPIC_AUTH_FAILED');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('402 -> ANTHROPIC_CREDITS_REQUIRED sem retry', async () => {
    const fetchMock = vi.fn(async () => respostaErro(402, 'insufficient credits'));
    vi.stubGlobal('fetch', fetchMock);
    const provider = criarProvider();
    const { erros } = await enviar(provider, 'Olá');
    expect(erros[0]?.code).toBe('ANTHROPIC_CREDITS_REQUIRED');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('404 -> ANTHROPIC_MODEL_UNAVAILABLE sem retry', async () => {
    const fetchMock = vi.fn(async () => respostaErro(404, 'model not found'));
    vi.stubGlobal('fetch', fetchMock);
    const provider = criarProvider();
    const { erros } = await enviar(provider, 'Olá');
    expect(erros[0]?.code).toBe('ANTHROPIC_MODEL_UNAVAILABLE');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('429 persistente esgota os retries e emite ANTHROPIC_RATE_LIMIT', async () => {
    const fetchMock = vi.fn(async () => respostaErro(429, 'rate limited'));
    vi.stubGlobal('fetch', fetchMock);
    const provider = criarProvider();
    const { erros } = await enviar(provider, 'Olá');
    expect(erros).toHaveLength(1);
    expect(erros[0].code).toBe('ANTHROPIC_RATE_LIMIT');
    expect(fetchMock).toHaveBeenCalledTimes(3); // 1 tentativa + 2 retries
  });

  it('timeout de 15s (simulado com 50ms) aborta e emite TRANSLATION_FAILED', async () => {
    const fetchMock = vi.fn(
      (_url: string, init?: { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const error = new Error('aborted');
            error.name = 'AbortError';
            reject(error);
          });
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const provider = criarProvider({ timeoutMs: 50 });
    const { finais, erros } = await enviar(provider, 'Olá');
    expect(finais).toHaveLength(0);
    expect(erros).toHaveLength(1);
    expect(erros[0].code).toBe('TRANSLATION_FAILED');
    expect(erros[0].message).toMatch(/timeout/i);
    expect(fetchMock).toHaveBeenCalledTimes(1); // timeout não retenta
  });

  it('envia x-api-key e o modelo configurado', async () => {
    const fetchMock = vi.fn(async () => respostaOk('Hi'));
    vi.stubGlobal('fetch', fetchMock);
    const provider = new AnthropicTranslationProvider({
      apiKey: 'sk-test',
      model: 'claude-x',
      retryDelayMs: 1,
    });
    await enviar(provider, 'Olá');
    const init = (fetchMock.mock.calls[0] as unknown[])[1] as unknown as {
      headers: Record<string, string>;
      body: string;
    };
    expect(init.headers['x-api-key']).toBe('sk-test');
    expect(JSON.parse(init.body).model).toBe('claude-x');
  });
});
