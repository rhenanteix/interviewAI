import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { JsonStore } from './store.js';
import type { Row } from './store.js';
import { chunkText } from './rag.js';

describe('JsonStore — chunks persistidos (Fase 3)', () => {
  let dir: string;
  let store: JsonStore;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'interviewia-chunks-'));
    store = new JsonStore(path.join(dir, 'local.json'));
  });
  afterEach(async () => {
    await store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('upload persiste chunks com chunkText e listDocumentChunks os devolve', async () => {
    // Texto longo o bastante para chunkText (1000/100) diferir das fatias
    // simples de 1000 chars: 3 chunks, o 2º começa no char 900 (overlap).
    const text = Array.from({ length: 2500 }, (_, i) => String(i % 10)).join('');
    const expected = chunkText(text);
    expect(expected).toHaveLength(3);

    await store.createDocument({ id: 'd1', userId: 'u1', name: 'cv.txt', size: text.length, chunks: expected.length, text });
    const saved = await store.createDocumentChunks('d1', expected);
    expect(saved).toHaveLength(3);
    expect(saved.map((r: Row) => r.chunkIndex)).toEqual([0, 1, 2]);
    expect(saved.every((r) => r.embedding === null)).toBe(true);

    const listed = await store.listDocumentChunks('d1');
    expect(listed.map((r: Row) => r.chunk)).toEqual(expected);
    expect(listed.map((r: Row) => r.chunkIndex)).toEqual([0, 1, 2]);
    // O chunk do meio prova que são os chunks persistidos (com overlap),
    // não as fatias de 1000 chars da derivação antiga.
    expect(listed[1].chunk).toBe(text.slice(900, 1900));
  });

  it('documento antigo sem chunks salvos continua derivando do texto', async () => {
    await store.createDocument({ id: 'd-old', userId: 'u1', name: 'old.txt', size: 5, chunks: 1, text: 'Node.js' });
    const listed = await store.listDocumentChunks('d-old');
    expect(listed).toHaveLength(1);
    expect(listed[0].chunk).toBe('Node.js');
    expect(listed[0].embedding).toBeNull();
  });

  it('documento sem texto não tem chunks', async () => {
    await store.createDocument({ id: 'd-empty', userId: 'u1', name: 'vazio.txt', size: 0, chunks: 0, text: '' });
    expect(await store.listDocumentChunks('d-empty')).toEqual([]);
    expect(await store.createDocumentChunks('d-empty', [])).toEqual([]);
  });

  it('reindexar substitui os chunks anteriores', async () => {
    await store.createDocument({ id: 'd1', userId: 'u1', name: 'cv.txt', size: 3, chunks: 1, text: 'abc' });
    await store.createDocumentChunks('d1', ['primeiro']);
    await store.createDocumentChunks('d1', ['segundo-a', 'segundo-b']);
    expect((await store.listDocumentChunks('d1')).map((r: Row) => r.chunk)).toEqual(['segundo-a', 'segundo-b']);
  });

  it('deleteDocument remove os chunks persistidos', async () => {
    await store.createDocument({ id: 'd1', userId: 'u1', name: 'cv.txt', size: 3, chunks: 1, text: 'abc' });
    await store.createDocumentChunks('d1', ['abc']);
    expect(await store.deleteDocument('d1', 'u1')).toBe(true);
    expect(await store.listDocumentChunks('d1')).toEqual([]);
  });

  it('deleteAccount remove os chunks dos documentos do usuário', async () => {
    await store.createUser({ id: 'u1', email: 'a@b.com', name: 'Ana', passwordHash: 'hash' });
    await store.createDocument({ id: 'd1', userId: 'u1', name: 'cv.txt', size: 3, chunks: 1, text: 'abc' });
    await store.createDocumentChunks('d1', ['abc']);
    await store.deleteAccount('u1');
    expect(await store.listDocumentChunks('d1')).toEqual([]);
  });

  it('updateDocumentChunkEmbeddings persiste vetores por chunkIndex e ignora nulls (Fase 4)', async () => {
    await store.createDocument({ id: 'd1', userId: 'u1', name: 'cv.txt', size: 3, chunks: 2, text: 'abc' });
    await store.createDocumentChunks('d1', ['primeiro chunk', 'segundo chunk']);
    await store.updateDocumentChunkEmbeddings('d1', [[0.1, 0.2], null]);
    const listed = await store.listDocumentChunks('d1');
    expect(listed[0].embedding).toEqual([0.1, 0.2]);
    expect(listed[1].embedding).toBeNull();
    // Segunda chamada sobrescreve só os índices com vetor.
    await store.updateDocumentChunkEmbeddings('d1', [null, [0.3, 0.4]]);
    const relisted = await store.listDocumentChunks('d1');
    expect(relisted[0].embedding).toEqual([0.1, 0.2]);
    expect(relisted[1].embedding).toEqual([0.3, 0.4]);
  });
});
