// Fase 2 — embeddings para RAG vetorial (pgvector).
// Contrato compartilhado: EmbeddingProvider com 1536 dimensões.
// Sem chave de provedor não há como gerar embeddings reais, por isso a
// única implementação nesta fase é o NoopEmbeddingProvider: nunca chama
// rede e devolve null para cada texto (o RAG cai para keyword, ver rag.ts).
// O provider real (Fase 3) implementa esta mesma interface.

// Fase 4 — HttpEmbeddingProvider: provider genérico de embeddings por
// HTTP, compatível com APIs estilo OpenAI (`POST {input, model}` ->
// `{data: [{embedding: number[]}]}`). Só é usado quando configurado
// (EMBEDDINGS_API_URL presente); sem configuração, a factory devolve o
// NoopEmbeddingProvider e nenhuma rede é chamada. A chave
// (EMBEDDINGS_API_KEY) é opcional — servidores locais podem não exigir
// autenticação. Dimensões fixas em 1536 (text-embedding-3-small); um
// vetor com outro tamanho é descartado (null) para não contaminar o
// ranking vetorial com dimensões incompatíveis.

export interface EmbeddingProvider {
  readonly dimensions: 1536;
  readonly configured: boolean;
  embed(texts: string[]): Promise<(number[] | null)[]>;
}

export class NoopEmbeddingProvider implements EmbeddingProvider {
  readonly dimensions = 1536 as const;
  readonly configured = false;

  async embed(texts: string[]): Promise<(number[] | null)[]> {
    return texts.map(() => null);
  }
}

export interface HttpEmbeddingConfig {
  apiUrl: string;
  apiKey?: string;
  model?: string;
  /** Timeout por requisição em ms (padrão 30000). */
  timeoutMs?: number;
  /** Injeção de fetch para testes (padrão: fetch global). */
  fetchImpl?: typeof fetch;
}

export interface ResolvedEmbeddingConfig {
  type: 'http' | 'noop';
  apiUrl?: string;
  apiKey?: string;
  model?: string;
  reason: string;
}

function clean(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

/**
 * Resolve a configuração de embeddings a partir do ambiente.
 * `EMBEDDINGS_API_URL` presente -> 'http'; ausente -> 'noop' (sem rede).
 * `EMBEDDINGS_MODEL` padrão: 'text-embedding-3-small' (1536 dims).
 * `EMBEDDINGS_API_KEY` opcional. Nunca lança erro no boot.
 */
export function resolveEmbeddingConfig(env: NodeJS.ProcessEnv = process.env): ResolvedEmbeddingConfig {
  const apiUrl = clean(env.EMBEDDINGS_API_URL);
  const apiKey = clean(env.EMBEDDINGS_API_KEY);
  const model = clean(env.EMBEDDINGS_MODEL) ?? 'text-embedding-3-small';
  if (!apiUrl) {
    return { type: 'noop', model, reason: 'EMBEDDINGS_API_URL ausente; usando noop (RAG por keyword).' };
  }
  return { type: 'http', apiUrl, apiKey, model, reason: 'EMBEDDINGS_API_URL presente' };
}

/** Factory: http quando configurado, noop caso contrário (nunca chama rede sem config). */
export function createEmbeddingProvider(config: ResolvedEmbeddingConfig): EmbeddingProvider {
  if (config.type === 'http' && config.apiUrl) {
    return new HttpEmbeddingProvider({ apiUrl: config.apiUrl, apiKey: config.apiKey, model: config.model });
  }
  return new NoopEmbeddingProvider();
}

export class HttpEmbeddingProvider implements EmbeddingProvider {
  readonly dimensions = 1536 as const;
  readonly configured = true;
  private readonly apiUrl: string;
  private readonly apiKey?: string;
  private readonly model: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(config: HttpEmbeddingConfig) {
    if (!config.apiUrl?.trim()) {
      throw new Error('HttpEmbeddingProvider requer apiUrl (EMBEDDINGS_API_URL).');
    }
    this.apiUrl = config.apiUrl.trim();
    this.apiKey = config.apiKey?.trim() || undefined;
    this.model = config.model?.trim() || 'text-embedding-3-small';
    this.timeoutMs = config.timeoutMs ?? 30000;
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  /**
   * Gera um embedding por texto, na mesma ordem da entrada. Vetores com
   * tamanho diferente de 1536 (ou inválidos) viram null, sem derrubar o
   * lote. Erro HTTP/rede/timeout lança — quem chama (upload) deve tratar
   * e seguir com embeddings NULL em vez de falhar a operação.
   */
  async embed(texts: string[]): Promise<(number[] | null)[]> {
    if (texts.length === 0) return [];
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await this.fetchImpl(this.apiUrl, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'content-type': 'application/json',
          ...(this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}),
        },
        body: JSON.stringify({ input: texts, model: this.model }),
      });
      if (!res.ok) {
        throw new Error(`Embeddings provider retornou HTTP ${res.status}`);
      }
      const data = (await res.json()) as { data?: Array<{ embedding?: unknown }> };
      const rows = Array.isArray(data?.data) ? data.data : [];
      return texts.map((_, i) => {
        const vec = rows[i]?.embedding;
        if (!Array.isArray(vec) || vec.length !== this.dimensions) return null;
        if (!vec.every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
        return vec as number[];
      });
    } finally {
      clearTimeout(timeout);
    }
  }
}
