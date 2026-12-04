import { describe, expect, it } from 'vitest';
import { chunkText, cosineSimilarity, parseEmbedding, retrieveRelevant, scoreChunks, embedChunks, embedQuery } from './rag.js';
import { NoopEmbeddingProvider } from '@interviewia/providers';
import type { EmbeddingProvider } from '@interviewia/providers';

// Provider mockado: vetor determinístico por texto (sem rede).
const mockEmbeddingProvider = (vectors: Record<string, number[]>): EmbeddingProvider => ({
  dimensions: 1536,
  configured: true,
  embed: async (texts: string[]) => texts.map((t) => vectors[t] ?? null),
});

describe('chunkText', () => {
  it('divide em pedaços de 1000 com overlap de 100 por padrão', () => {
    const text = 'a'.repeat(2500);
    const chunks = chunkText(text);
    expect(chunks).toHaveLength(3);
    expect(chunks[0]).toHaveLength(1000);
    expect(chunks[1]).toHaveLength(1000);
    expect(chunks[2]).toHaveLength(700);
    // overlap: o fim do chunk 0 é o começo do chunk 1 (mesmo caractere, mas
    // com texto variado dá para conferir a sobreposição de fato)
    const varied = Array.from({ length: 2500 }, (_, i) => String(i % 10)).join('');
    const c = chunkText(varied);
    expect(c[0].slice(-100)).toBe(c[1].slice(0, 100));
  });

  it('respeita size/overlap explícitos e não entra em loop com overlap >= size', () => {
    expect(chunkText('abcdefghij', 4, 2)).toEqual(['abcd', 'cdef', 'efgh', 'ghij']);
    expect(chunkText('abc', 2, 99)).toEqual(['ab', 'bc']);
    expect(chunkText('curto')).toEqual(['curto']);
    expect(chunkText('')).toEqual([]);
  });
});

describe('cosineSimilarity', () => {
  it('1 para vetores iguais, 0 para ortogonais, -1 para opostos', () => {
    expect(cosineSimilarity([1, 0], [1, 0])).toBeCloseTo(1);
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0);
    expect(cosineSimilarity([1, 1], [-1, -1])).toBeCloseTo(-1);
    expect(cosineSimilarity([3, 4], [3, 4])).toBeCloseTo(1);
  });

  it('0 para vetores vazios, de tamanhos diferentes ou nulos', () => {
    expect(cosineSimilarity([], [])).toBe(0);
    expect(cosineSimilarity([1, 2], [1])).toBe(0);
    expect(cosineSimilarity([0, 0], [1, 2])).toBe(0);
  });
});

describe('parseEmbedding', () => {
  it('aceita array e string pgvector; rejeita inválidos', () => {
    expect(parseEmbedding([0.1, 0.2])).toEqual([0.1, 0.2]);
    expect(parseEmbedding('[0.1, 0.2, -3]')).toEqual([0.1, 0.2, -3]);
    expect(parseEmbedding(null)).toBeNull();
    expect(parseEmbedding(undefined)).toBeNull();
    expect(parseEmbedding([])).toBeNull();
    expect(parseEmbedding('[a, b]')).toBeNull();
    expect(parseEmbedding('')).toBeNull();
  });
});

describe('scoreChunks — fallback keyword sem embedding', () => {
  const chunks = [
    { chunk: 'Trabalho com Node.js há cinco anos em backend.' },
    { chunk: 'Gosto de cozinhar nas horas vagas.' },
    { chunk: 'Node.js e TypeScript são meu dia a dia.' },
  ];

  it('pontua por sobreposição de palavras e marca method keyword', () => {
    const scored = scoreChunks('experiência com Node.js', chunks);
    expect(scored.map((s) => s.method)).toEqual(['keyword', 'keyword', 'keyword']);
    expect(scored[0].score).toBe(2); // "com" e "node" casam ("js" tem 2 letras, é ignorado)
    expect(scored[1].score).toBe(0);
    expect(scored[2].score).toBe(1); // só "node"
  });

  it('usa cosseno quando há embedding válido no chunk e na consulta', () => {
    const vec = scoreChunks('qualquer coisa', [{ chunk: 'x', embedding: [1, 0] }], [1, 0]);
    expect(vec[0].method).toBe('vector');
    expect(vec[0].score).toBeCloseTo(1);
    // string pgvector também vale
    const fromString = scoreChunks('q', [{ chunk: 'x', embedding: '[0, 1]' }], [0, 1]);
    expect(fromString[0].method).toBe('vector');
    // sem embedding de consulta, cai para keyword mesmo com vetor no chunk
    const noQueryVec = scoreChunks('x', [{ chunk: 'x', embedding: [1, 0] }]);
    expect(noQueryVec[0].method).toBe('keyword');
  });
});

describe('retrieveRelevant', () => {
  it('ordena por score, descarta score 0 e limita a 5 por padrão', () => {
    const chunks = [
      { chunk: 'Node.js backend', chunkIndex: 0 },
      { chunk: 'nada a ver aqui', chunkIndex: 1 },
      { chunk: 'Node.js TypeScript Node.js', chunkIndex: 2 },
    ];
    const top = retrieveRelevant('Node.js TypeScript', chunks);
    expect(top).toHaveLength(2);
    expect(top[0].chunkIndex).toBe(2);
    expect(top[0].score).toBe(2); // "node" + "typescript"
    expect(top[1].chunkIndex).toBe(0);
    expect(top[1].score).toBe(1); // só "node"
    expect(top[0].method).toBe('keyword');
  });

  it('respeita o limit e preserva os campos do chunk', () => {
    const chunks = Array.from({ length: 8 }, (_, i) => ({ chunk: 'Node.js texto', documentId: 'd1', chunkIndex: i }));
    const top = retrieveRelevant('Node.js', chunks, 3);
    expect(top).toHaveLength(3);
    expect(top[0].documentId).toBe('d1');
  });

  it('retorna vazio quando nada casa', () => {
    expect(retrieveRelevant('zzzqqq', [{ chunk: 'nada aqui' }])).toEqual([]);
  });
});

describe('embedChunks / embedQuery (Fase 4)', () => {
  it('sem provider configurado devolve nulls sem chamar rede (retrieve segue keyword)', async () => {
    const saved = process.env.EMBEDDINGS_API_URL;
    delete process.env.EMBEDDINGS_API_URL;
    try {
      await expect(embedChunks(['a', 'b'], new NoopEmbeddingProvider())).resolves.toEqual([null, null]);
      // Sem provider injetado e sem env, também resolve para noop.
      await expect(embedChunks(['a'])).resolves.toEqual([null]);
      await expect(embedQuery('Node.js')).resolves.toBeNull();
    } finally {
      if (saved !== undefined) process.env.EMBEDDINGS_API_URL = saved;
    }
  });

  it('com provider mockado devolve os vetores na ordem e completa faltantes com null', async () => {
    const provider = mockEmbeddingProvider({ 'chunk um': [1, 0], 'chunk dois': [0, 1] });
    await expect(embedChunks(['chunk um', 'chunk dois'], provider)).resolves.toEqual([
      [1, 0],
      [0, 1],
    ]);
    // Texto sem vetor no mock -> null, sem derrubar os demais.
    await expect(embedChunks(['chunk um', 'sem vetor'], provider)).resolves.toEqual([[1, 0], null]);
    await expect(embedQuery('chunk dois', provider)).resolves.toEqual([0, 1]);
    await expect(embedChunks([], provider)).resolves.toEqual([]);
  });

  it('retrieve em modo vector: o cosseno decide, não a sobreposição de palavras', async () => {
    const provider = mockEmbeddingProvider({ cozinhar: [0.6, 0.8], 'Node.js': [0, 1] });
    const chunks = [
      { chunk: 'Cozinhar receitas de família aos domingos.', embedding: await embedQuery('cozinhar', provider) },
      { chunk: 'Backend com Node.js e TypeScript.', embedding: await embedQuery('Node.js', provider) },
    ];
    // A consulta casa por keyword com o chunk de cozinhar, mas o vetor da
    // consulta aponta para o chunk de Node.js: em modo vector, ele vence.
    const top = retrieveRelevant('cozinhar', chunks, 5, [0, 1]);
    expect(top).toHaveLength(2);
    expect(top[0].chunk).toContain('Node.js');
    expect(top[0].method).toBe('vector');
    expect(top[0].score).toBeCloseTo(1);
    expect(top[1].method).toBe('vector');
    expect(top[1].score).toBeCloseTo(0.8);
    // Sem queryEmbedding, os mesmos chunks com vetor caem para keyword.
    const keyword = retrieveRelevant('cozinhar', chunks);
    expect(keyword[0].chunk).toContain('Cozinhar');
    expect(keyword[0].method).toBe('keyword');
  });
});
