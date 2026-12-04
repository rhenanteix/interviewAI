import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { JsonStore } from './store.js';
import { chunkText } from './rag.js';

// platform.ts exige JWT_SECRET >= 32 chars no import; o DATA_FILE aponta
// para um arquivo temporário para não tocar no banco local de verdade.
process.env.JWT_SECRET = 'fase3-teste-segredo-com-mais-de-32-caracteres';
const dataDir = mkdtempSync(path.join(tmpdir(), 'interviewia-platform-'));
process.env.DATA_FILE = path.join(dataDir, 'local.json');
delete process.env.DATABASE_URL;

describe('JsonStore — getSession, busca, updateProfile e endSession (Fase 3)', () => {
  let dir: string;
  let store: JsonStore;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'interviewia-sessions-'));
    store = new JsonStore(path.join(dir, 'local.json'));
  });
  afterEach(async () => {
    await store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  async function seed() {
    await store.createProfile({ id: 'p1', userId: 'u1', name: 'Dev', context: 'Node', targetLang: 'pt-BR', tone: 'neutral' });
    await store.createProfile({ id: 'p2', userId: 'u1', name: 'PM', context: 'Produto', targetLang: 'en-US', tone: 'formal' });
    await store.createSession({ id: 's1', userId: 'u1', profileId: 'p1', mode: 'assist', startedAt: '2026-12-01T10:00:00.000Z', turns: [] });
    await store.addTurn('s1', { id: 't1', original: 'Tell me about Node.js', translation: 'Fale sobre Node.js', answer: 'Cinco anos de backend.' });
    await store.createSession({ id: 's2', userId: 'u1', profileId: 'p2', mode: 'translate', startedAt: '2026-12-03T10:00:00.000Z', turns: [] });
    await store.addTurn('s2', { id: 't2', original: 'How do you handle conflict?', translation: 'Como lida com conflitos?', answer: 'Com escuta.' });
  }

  it('getSession devolve a sessão com turnos e respeita o dono', async () => {
    await seed();
    const s = await store.getSession('s1', 'u1');
    expect(s?.id).toBe('s1');
    expect(s?.turns).toHaveLength(1);
    expect(s?.turns[0].original).toBe('Tell me about Node.js');
    expect(await store.getSession('s1', 'outro-usuario')).toBeUndefined();
    expect(await store.getSession('inexistente', 'u1')).toBeUndefined();
  });

  it('searchSessions: q busca em original, translation e answer', async () => {
    await seed();
    expect((await store.searchSessions('u1', { q: 'node.js' })).map((s) => s.id)).toEqual(['s1']);
    expect((await store.searchSessions('u1', { q: 'conflitos' })).map((s) => s.id)).toEqual(['s2']);
    expect((await store.searchSessions('u1', { q: 'escuta' })).map((s) => s.id)).toEqual(['s2']);
    expect((await store.searchSessions('u1', { q: 'NODE.JS' })).map((s) => s.id)).toEqual(['s1']);
    expect(await store.searchSessions('u1', { q: 'zzz-nada' })).toEqual([]);
  });

  it('searchSessions: profileId e intervalo de datas', async () => {
    await seed();
    expect((await store.searchSessions('u1', { profileId: 'p2' })).map((s) => s.id)).toEqual(['s2']);
    expect((await store.searchSessions('u1', { from: '2026-12-02T00:00:00.000Z' })).map((s) => s.id)).toEqual(['s2']);
    expect((await store.searchSessions('u1', { to: '2026-12-02T00:00:00.000Z' })).map((s) => s.id)).toEqual(['s1']);
    expect((await store.searchSessions('u1', { from: '2026-12-01T00:00:00.000Z', to: '2026-12-03T10:00:00.000Z' })).map((s) => s.id)).toEqual(['s1', 's2']);
    expect((await store.searchSessions('u1', { profileId: 'p1', q: 'backend' })).map((s) => s.id)).toEqual(['s1']);
    expect((await store.searchSessions('u1', { profileId: 'p1', q: 'conflitos' }))).toEqual([]);
  });

  it('updateProfile atualiza só os campos enviados', async () => {
    await seed();
    const updated = await store.updateProfile('p1', 'u1', { name: 'Dev Senior', tone: 'formal' });
    expect(updated).toMatchObject({ id: 'p1', name: 'Dev Senior', tone: 'formal', context: 'Node', targetLang: 'pt-BR' });
    expect((await store.listProfiles('u1')).find((p) => p.id === 'p1')?.name).toBe('Dev Senior');
    expect(await store.updateProfile('p1', 'outro-usuario', { name: 'X' })).toBeUndefined();
    expect(await store.updateProfile('inexistente', 'u1', { name: 'X' })).toBeUndefined();
  });

  it('endSession marca endedAt e respeita o dono', async () => {
    await seed();
    expect((await store.getSession('s1', 'u1'))?.endedAt).toBeUndefined();
    const ended = await store.endSession('s1', 'u1');
    expect(ended?.endedAt).toBeTruthy();
    expect((await store.getSession('s1', 'u1'))?.endedAt).toBe(ended?.endedAt);
    expect(await store.endSession('s1', 'outro-usuario')).toBeUndefined();
    expect(await store.endSession('inexistente', 'u1')).toBeUndefined();
  });
});

describe('Endpoints de produto (Fase 3) via HTTP', () => {
  let app: any;
  let token: string;
  let profileId: string;
  let sessionId: string;

  beforeAll(async () => {
    const Fastify = (await import('fastify')).default;
    const { registerPlatform } = await import('./platform.js');
    app = Fastify();
    await registerPlatform(app);
    await app.ready();

    const reg = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ email: 'fase3@teste.com', password: 'senha-segura-123', name: 'Teste' }),
    });
    expect(reg.statusCode).toBe(200);
    token = JSON.parse(reg.body).accessToken;

    const auth = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const prof = await app.inject({
      method: 'POST', url: '/api/v1/profiles', headers: auth,
      payload: JSON.stringify({ name: 'Dev', context: 'Node.js', targetLang: 'pt-BR', tone: 'neutral' }),
    });
    expect(prof.statusCode).toBe(200);
    profileId = JSON.parse(prof.body).id;

    const sess = await app.inject({
      method: 'POST', url: '/api/v1/sessions', headers: auth,
      payload: JSON.stringify({ profileId, mode: 'assist' }),
    });
    expect(sess.statusCode).toBe(200);
    sessionId = JSON.parse(sess.body).id;

    const turn = await app.inject({
      method: 'POST', url: `/api/v1/sessions/${sessionId}/turns`, headers: auth,
      payload: JSON.stringify({ original: 'Tell me about Kubernetes', translation: 'Fale sobre Kubernetes', answer: 'Orquestro clusters há anos.', speaker: 0, confidence: 0.9 }),
    });
    expect(turn.statusCode).toBe(200);
  });

  afterAll(async () => {
    await app.close();
    // O audit() da plataforma é fire-and-forget: dá tempo do persist()
    // pendente terminar antes de apagar o diretório de dados.
    await new Promise((r) => setTimeout(r, 500));
    rmSync(dataDir, { recursive: true, force: true });
  });

  const auth = () => ({ authorization: `Bearer ${token}`, 'content-type': 'application/json' });
  // Sem content-type: POST sem corpo com 'application/json' faz o Fastify
  // tentar parsear um corpo vazio e devolver 400.
  const authNoBody = () => ({ authorization: `Bearer ${token}` });

  it('GET /api/v1/sessions/:id devolve o detalhe com turnos; 404 para desconhecida', async () => {
    const res = await app.inject({ method: 'GET', url: `/api/v1/sessions/${sessionId}`, headers: auth() });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.id).toBe(sessionId);
    expect(body.turns).toHaveLength(1);
    expect(body.turns[0].original).toBe('Tell me about Kubernetes');

    const missing = await app.inject({ method: 'GET', url: '/api/v1/sessions/nao-existe', headers: auth() });
    expect(missing.statusCode).toBe(404);
  });

  it('ids :id fora do formato UUID devolvem 404 (nunca 500 no Postgres)', async () => {
    // Regressão: o DbStore estourava 500 (sintaxe inválida de uuid) para ids
    // malformados; a guarda no preHandler devolve 404 antes de tocar o banco.
    // POST /end sem corpo usa authNoBody (ver comentário no helper): com
    // 'content-type: application/json' e corpo vazio o parser do Fastify
    // devolve 400 antes do handler — comportamento documentado, não é o 500.
    const cases: Array<{ method: 'GET' | 'POST' | 'PATCH'; url: string; headers: () => Record<string, string>; payload?: unknown }> = [
      { method: 'GET', url: '/api/v1/sessions/nao-existe', headers: auth },
      { method: 'POST', url: '/api/v1/sessions/nao-existe/end', headers: authNoBody },
      { method: 'GET', url: '/api/v1/sessions/nao-existe/export?format=txt', headers: auth },
      { method: 'PATCH', url: '/api/v1/profiles/nao-existe', headers: auth, payload: { tone: 'formal' } },
    ];
    for (const c of cases) {
      const res = await app.inject({ method: c.method, url: c.url, headers: c.headers(), payload: c.payload ? JSON.stringify(c.payload) : undefined });
      expect(res.statusCode).toBe(404);
    }
  });

  it('GET /api/v1/sessions com ?q=, ?profileId=, ?from= e ?to=', async () => {
    const byQ = await app.inject({ method: 'GET', url: '/api/v1/sessions?q=kubernetes', headers: auth() });
    expect(JSON.parse(byQ.body).items.map((s: any) => s.id)).toEqual([sessionId]);

    const noMatch = await app.inject({ method: 'GET', url: '/api/v1/sessions?q=zzz-nada', headers: auth() });
    expect(JSON.parse(noMatch.body).items).toEqual([]);

    const byProfile = await app.inject({ method: 'GET', url: `/api/v1/sessions?profileId=${profileId}`, headers: auth() });
    expect(JSON.parse(byProfile.body).items.map((s: any) => s.id)).toEqual([sessionId]);

    const past = new Date(Date.now() - 86400000).toISOString();
    const future = new Date(Date.now() + 86400000).toISOString();
    const inRange = await app.inject({ method: 'GET', url: `/api/v1/sessions?from=${past}&to=${future}`, headers: auth() });
    expect(JSON.parse(inRange.body).items.map((s: any) => s.id)).toEqual([sessionId]);

    const outOfRange = await app.inject({ method: 'GET', url: `/api/v1/sessions?from=${future}`, headers: auth() });
    expect(JSON.parse(outOfRange.body).items).toEqual([]);

    const all = await app.inject({ method: 'GET', url: '/api/v1/sessions', headers: auth() });
    expect(JSON.parse(all.body).items.map((s: any) => s.id)).toEqual([sessionId]);
  });

  it('PATCH /api/v1/profiles/:id atualiza name/tone; 404 para desconhecido', async () => {
    const res = await app.inject({
      method: 'PATCH', url: `/api/v1/profiles/${profileId}`, headers: auth(),
      payload: JSON.stringify({ name: 'Dev Senior', tone: 'formal' }),
    });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({ id: profileId, name: 'Dev Senior', tone: 'formal', context: 'Node.js' });

    const missing = await app.inject({
      method: 'PATCH', url: '/api/v1/profiles/nao-existe', headers: auth(),
      payload: JSON.stringify({ name: 'X' }),
    });
    expect(missing.statusCode).toBe(404);
  });

  it('GET /api/v1/sessions/:id/export?format=txt e json; 400 para formato inválido', async () => {
    const txt = await app.inject({ method: 'GET', url: `/api/v1/sessions/${sessionId}/export?format=txt`, headers: auth() });
    expect(txt.statusCode).toBe(200);
    expect(txt.headers['content-type']).toMatch(/text\/plain/);
    expect(txt.body).toContain('Tell me about Kubernetes');
    expect(txt.body).toContain('Fale sobre Kubernetes');
    expect(txt.body).toContain('Orquestro clusters há anos.');
    expect(txt.body).toContain('Falante 0');
    expect(txt.body).toContain(`Sessão ${sessionId}`);

    const json = await app.inject({ method: 'GET', url: `/api/v1/sessions/${sessionId}/export?format=json`, headers: auth() });
    expect(json.statusCode).toBe(200);
    expect(JSON.parse(json.body).id).toBe(sessionId);
    expect(JSON.parse(json.body).turns).toHaveLength(1);

    const bad = await app.inject({ method: 'GET', url: `/api/v1/sessions/${sessionId}/export?format=pdf`, headers: auth() });
    expect(bad.statusCode).toBe(400);

    const missing = await app.inject({ method: 'GET', url: '/api/v1/sessions/nao-existe/export?format=txt', headers: auth() });
    expect(missing.statusCode).toBe(404);
  });

  it('POST /api/v1/sessions/:id/end marca endedAt; 404 para desconhecida', async () => {
    const res = await app.inject({ method: 'POST', url: `/api/v1/sessions/${sessionId}/end`, headers: authNoBody() });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).endedAt).toBeTruthy();

    const detail = await app.inject({ method: 'GET', url: `/api/v1/sessions/${sessionId}`, headers: auth() });
    expect(JSON.parse(detail.body).endedAt).toBeTruthy();

    const missing = await app.inject({ method: 'POST', url: '/api/v1/sessions/nao-existe/end', headers: authNoBody() });
    expect(missing.statusCode).toBe(404);
  });

  it('upload persiste chunks (chunkText) e /retrieve usa os chunks persistidos', async () => {
    const text = 'O candidato trabalhou com kubernetes em produção. ' + 'x'.repeat(2400);
    const boundary = '----fase3boundary';
    const payload = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="cv.txt"\r\nContent-Type: text/plain\r\n\r\n${text}\r\n--${boundary}--\r\n`,
    );
    const up = await app.inject({
      method: 'POST',
      url: '/api/v1/documents',
      headers: { authorization: `Bearer ${token}`, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload,
    });
    expect(up.statusCode).toBe(200);
    const doc = JSON.parse(up.body);
    expect(doc.chunks).toBe(chunkText(text).length);

    const ret = await app.inject({
      method: 'POST', url: '/api/v1/retrieve', headers: auth(),
      payload: JSON.stringify({ query: 'kubernetes produção' }),
    });
    expect(ret.statusCode).toBe(200);
    const body = JSON.parse(ret.body);
    expect(body.mode).toBe('keyword');
    expect(body.embeddings).toBe('noop-pending-key');
    expect(body.items.length).toBeGreaterThan(0);
    expect(body.items[0].documentId).toBe(doc.id);
    expect(body.items[0].chunk).toContain('kubernetes');
    // Cada chunk devolvido é um dos chunks persistidos (chunkText com
    // overlap), não uma fatia de 1000 chars da derivação antiga.
    const persisted = chunkText(text);
    for (const item of body.items) expect(persisted).toContain(item.chunk);
  });
});
