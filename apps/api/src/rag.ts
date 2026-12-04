// Fase 2 — RAG: chunking, similaridade de cosseno e ranking de chunks.
// Dois métodos de pontuação:
// - 'vector': quando o chunk tem embedding válido (1536 dims) e a consulta
//   também tem embedding — hoje nunca acontece, porque o único provider
//   de embeddings é o NoopEmbeddingProvider (sem chave, Fase 3).
// - 'keyword': fallback por sobreposição de palavras (3+ letras), o mesmo
//   comportamento do endpoint /api/v1/retrieve da Fase 1.
// Sem embeddings, todo o ranking é keyword; com embeddings, os chunks com
// vetor usam cosseno. O endpoint escolhe o mode da resposta pelo método
// do chunk melhor ranqueado.
//
// Fase 4 — embedChunks(): gera embeddings dos chunks com o provider
// resolvido do ambiente (EMBEDDINGS_API_URL + EMBEDDINGS_API_KEY). Sem
// configuração, devolve nulls sem chamar rede e o retrieve continua em
// modo keyword; com provider, os vetores são persistidos em
// document_chunks.embedding (Store.updateDocumentChunkEmbeddings) e o
// retrieve pode usar cosseno — o endpoint /retrieve embute a consulta com
// embedQuery() (Fase 4, integração).

import {
  createEmbeddingProvider,
  resolveEmbeddingConfig,
} from '@interviewia/providers';
import type { EmbeddingProvider } from '@interviewia/providers';

export type ChunkEmbedding = number[] | string | null | undefined;

export interface RetrievableChunk {
  chunk: string;
  embedding?: ChunkEmbedding;
}

export interface ScoredChunk {
  chunk: string;
  score: number;
  method: 'vector' | 'keyword';
}

const WORD_RE = /[\p{L}\p{N}]{3,}/gu;

function words(text: string): string[] {
  return text.toLowerCase().match(WORD_RE) || [];
}

/** Divide o texto em pedaços de `size` caracteres com `overlap` de sobreposição. */
export function chunkText(text: string, size = 1000, overlap = 100): string[] {
  if (!text) return [];
  const safeSize = Math.max(1, Math.floor(size));
  const safeOverlap = Math.min(Math.max(0, Math.floor(overlap)), safeSize - 1);
  const step = safeSize - safeOverlap;
  const chunks: string[] = [];
  for (let start = 0; start < text.length; start += step) {
    chunks.push(text.slice(start, start + safeSize));
    if (start + safeSize >= text.length) break;
  }
  return chunks;
}

/** Similaridade de cosseno entre dois vetores; 0 se inválidos ou de tamanhos diferentes. */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

/** Aceita vetor como array ou como string pgvector ("[0.1,0.2,...]"); null se inválido. */
export function parseEmbedding(embedding: ChunkEmbedding): number[] | null {
  if (Array.isArray(embedding)) {
    return embedding.length > 0 && embedding.every((n) => typeof n === 'number' && Number.isFinite(n)) ? embedding : null;
  }
  if (typeof embedding === 'string') {
    const cleaned = embedding.trim().replace(/^\[|\]$/g, '');
    if (!cleaned) return null;
    const nums = cleaned.split(',').map((s) => Number(s.trim()));
    return nums.length > 0 && nums.every((n) => Number.isFinite(n)) ? nums : null;
  }
  return null;
}

function keywordScore(queryWords: string[], chunk: string): number {
  if (queryWords.length === 0) return 0;
  const lower = chunk.toLowerCase();
  return queryWords.filter((w) => lower.includes(w)).length;
}

/**
 * Pontua cada chunk contra a consulta. Sem embedding válido no chunk (ou
 * sem embedding de consulta), usa keyword. `queryEmbedding` é opcional:
 * sem ele, mesmo chunks com vetor caem para keyword.
 */
export function scoreChunks(
  query: string,
  chunks: RetrievableChunk[],
  queryEmbedding?: number[] | null,
): ScoredChunk[] {
  const queryWords = words(query);
  const queryVec = queryEmbedding && queryEmbedding.length > 0 ? queryEmbedding : null;
  return chunks.map(({ chunk, embedding }) => {
    const vec = parseEmbedding(embedding);
    if (vec && queryVec && vec.length === queryVec.length) {
      return { chunk, score: cosineSimilarity(queryVec, vec), method: 'vector' as const };
    }
    return { chunk, score: keywordScore(queryWords, chunk), method: 'keyword' as const };
  });
}

/**
 * Devolve os chunks mais relevantes, ordenados por score (maior primeiro),
 * preservando os demais campos do chunk (documentId, chunkIndex, ...).
 * Chunks com score 0 são descartados, como no keyword da Fase 1.
 */
export function retrieveRelevant<T extends RetrievableChunk>(
  query: string,
  chunks: T[],
  limit = 5,
  queryEmbedding?: number[] | null,
): Array<T & ScoredChunk> {
  const scored = scoreChunks(query, chunks, queryEmbedding);
  return scored
    .map((s, i) => ({ ...chunks[i], ...s }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(0, limit));
}

/**
 * Fontes dos chunks que fundamentam uma resposta: os chunks mais
 * relevantes para a pergunta, com documento, índice, score e método —
 * a proveniência que o evento `answer` devolve em `sources` (Etapa 4
 * do piloto; antes era `sources: []` fixo). A citação é a primeira
 * frase do chunk com sobreposição de palavras com a pergunta.
 */
export interface ChunkSource {
  documentId?: string;
  name?: string;
  chunkIndex?: number;
  quote: string;
  score: number;
  method: 'vector' | 'keyword';
}

export function chunkSources<T extends RetrievableChunk & { documentId?: string; name?: string; chunkIndex?: number }>(
  query: string,
  chunks: T[],
  limit = 2,
  queryEmbedding?: number[] | null,
): ChunkSource[] {
  const top = retrieveRelevant(query, chunks, limit, queryEmbedding);
  const queryWords = words(query);
  return top.map(({ documentId, name, chunk, chunkIndex, score, method }) => {
    const sentences = chunk
      .split(/(?<=[.!?\n])\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const best =
      sentences
        .map((s) => ({ s, score: words(s).filter((w) => queryWords.includes(w)).length }))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)[0]?.s ?? sentences[0] ?? chunk.slice(0, 200);
    return { documentId, name, chunkIndex, quote: `“${best}”`, score, method };
  });
}

/**
 * Gera um embedding por chunk, na mesma ordem. Sem provider configurado
 * (sem EMBEDDINGS_API_URL) devolve null para cada chunk sem chamar rede —
 * o chamador persiste NULL e o retrieve segue em modo keyword. Com
 * provider, vetores inválidos já voltam null do provider. Erro de rede/
 * HTTP propaga: quem chama (upload) deve tratar e seguir com NULL em vez
 * de falhar a operação. `provider` é injetável para testes.
 */
export async function embedChunks(
  chunks: string[],
  provider?: EmbeddingProvider,
): Promise<(number[] | null)[]> {
  const p = provider ?? createEmbeddingProvider(resolveEmbeddingConfig(process.env));
  if (!p.configured) return chunks.map(() => null);
  if (chunks.length === 0) return [];
  const out = await p.embed(chunks);
  return chunks.map((_, i) => out[i] ?? null);
}

/**
 * Embute a consulta para o retrieve vetorial: sem provider configurado
 * devolve null (retrieve cai para keyword); com provider, devolve o vetor
 * (ou null se o provider não gerar). O endpoint /retrieve chama esta
 * função (Fase 4, integração) e o ranking vetorial é exercido via
 * retrieveRelevant() com o queryEmbedding devolvido aqui.
 */
export async function embedQuery(
  query: string,
  provider?: EmbeddingProvider,
): Promise<number[] | null> {
  const p = provider ?? createEmbeddingProvider(resolveEmbeddingConfig(process.env));
  if (!p.configured) return null;
  const [vec] = await p.embed([query]);
  return vec ?? null;
}
