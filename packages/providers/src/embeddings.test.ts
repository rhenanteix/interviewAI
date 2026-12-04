import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import {
  NoopEmbeddingProvider,
  HttpEmbeddingProvider,
  resolveEmbeddingConfig,
  createEmbeddingProvider,
} from './embeddings.js';

describe('NoopEmbeddingProvider (Fase 2 — sem chave, sem rede)', () => {
  it('tem 1536 dimensões e configured=false', () => {
    const p = new NoopEmbeddingProvider();
    expect(p.dimensions).toBe(1536);
    expect(p.configured).toBe(false);
  });

  it('embed devolve null para cada texto, sem chamar rede', async () => {
    const p = new NoopEmbeddingProvider();
    await expect(p.embed(['olá', 'entrevista', ''])).resolves.toEqual([null, null, null]);
    await expect(p.embed([])).resolves.toEqual([]);
  });
});

describe('resolveEmbeddingConfig / createEmbeddingProvider (Fase 4)', () => {
  it('sem EMBEDDINGS_API_URL resolve noop e a factory devolve Noop', () => {
    const config = resolveEmbeddingConfig({});
    expect(config.type).toBe('noop');
    const provider = createEmbeddingProvider(config);
    expect(provider).toBeInstanceOf(NoopEmbeddingProvider);
    expect(provider.configured).toBe(false);
  });

  it('com EMBEDDINGS_API_URL resolve http (chave opcional) e a factory devolve Http', () => {
    const config = resolveEmbeddingConfig({
      EMBEDDINGS_API_URL: 'https://exemplo.test/v1/embeddings',
    });
    expect(config.type).toBe('http');
    expect(config.model).toBe('text-embedding-3-small');
    const provider = createEmbeddingProvider(config);
    expect(provider).toBeInstanceOf(HttpEmbeddingProvider);
    expect(provider.configured).toBe(true);
    expect(provider.dimensions).toBe(1536);
  });

  it('respeita EMBEDDINGS_MODEL e EMBEDDINGS_API_KEY quando definidos', () => {
    const config = resolveEmbeddingConfig({
      EMBEDDINGS_API_URL: 'https://exemplo.test/v1/embeddings',
      EMBEDDINGS_API_KEY: 'chave-falsa',
      EMBEDDINGS_MODEL: 'outro-modelo',
    });
    expect(config.model).toBe('outro-modelo');
    expect(config.apiKey).toBe('chave-falsa');
  });

  it('URL só com espaços conta como ausente (nunca chama rede)', () => {
    expect(resolveEmbeddingConfig({ EMBEDDINGS_API_URL: '   ' }).type).toBe('noop');
  });
});

describe('HttpEmbeddingProvider (fetch mockado — sem rede real)', () => {
  const vec1536 = (fill: number) => Array.from({ length: 1536 }, () => fill);

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function mockFetchOk(vectors: Array<number[] | null>) {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ data: vectors.map((embedding) => ({ embedding })) }),
    } as unknown as Response);
    return fetchMock;
  }

  it('POST no endpoint configurado com input+model e devolve vetores na ordem', async () => {
    const fetchMock = mockFetchOk([vec1536(0.1), vec1536(0.2)]);
    const p = new HttpEmbeddingProvider({
      apiUrl: 'https://exemplo.test/v1/embeddings',
      apiKey: 'chave-falsa',
      model: 'text-embedding-3-small',
    });
    expect(p.configured).toBe(true);
    const out = await p.embed(['primeiro chunk', 'segundo chunk']);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://exemplo.test/v1/embeddings');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer chave-falsa');
    expect(JSON.parse(String(init.body))).toEqual({
      input: ['primeiro chunk', 'segundo chunk'],
      model: 'text-embedding-3-small',
    });
    expect(out).toHaveLength(2);
    expect(out[0]).toHaveLength(1536);
    expect(out[0]![0]).toBeCloseTo(0.1);
    expect(out[1]![0]).toBeCloseTo(0.2);
  });

  it('sem apiKey não envia Authorization (servidor local sem auth)', async () => {
    const fetchMock = mockFetchOk([vec1536(0.5)]);
    const p = new HttpEmbeddingProvider({ apiUrl: 'http://localhost:8080/embeddings' });
    await p.embed(['x']);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.headers).not.toHaveProperty('authorization');
  });

  it('vetor com dimensão errada ou inválido vira null sem derrubar o lote', async () => {
    mockFetchOk([[1, 2], vec1536(0.3)]);
    const p = new HttpEmbeddingProvider({ apiUrl: 'https://exemplo.test/v1/embeddings' });
    const out = await p.embed(['a', 'b']);
    expect(out[0]).toBeNull();
    expect(out[1]).toHaveLength(1536);
  });

  it('lista vazia não chama rede', async () => {
    const fetchMock = vi.mocked(fetch);
    const p = new HttpEmbeddingProvider({ apiUrl: 'https://exemplo.test/v1/embeddings' });
    await expect(p.embed([])).resolves.toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('HTTP não-OK lança (quem chama decide seguir com NULL)', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue({ ok: false, status: 401, json: async () => ({}) } as unknown as Response);
    const p = new HttpEmbeddingProvider({ apiUrl: 'https://exemplo.test/v1/embeddings' });
    await expect(p.embed(['x'])).rejects.toThrow('HTTP 401');
  });

  it('construtor sem apiUrl lança', () => {
    expect(() => new HttpEmbeddingProvider({ apiUrl: '  ' })).toThrow('apiUrl');
  });
});
