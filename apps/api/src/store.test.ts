import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { JsonStore, createStore, hashToken } from './store.js';

describe('JsonStore (Fase 1 — fallback sem banco)', () => {
  let dir: string;
  let store: JsonStore;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'interviewia-store-'));
    store = new JsonStore(path.join(dir, 'local.json'));
  });
  afterEach(async () => {
    await store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('cria e encontra usuário, perfil, documento e sessão com turnos', async () => {
    const user = await store.createUser({ id: 'u1', email: 'a@b.com', name: 'Ana', passwordHash: 'hash' });
    expect(await store.findUserByEmail('a@b.com')).toEqual(user);
    expect(await store.findUserById('u1')).toEqual(user);

    await store.createProfile({ id: 'p1', userId: 'u1', name: 'Dev', context: 'Trabalho com Node.js há 5 anos.', targetLang: 'pt-BR', tone: 'neutral' });
    expect((await store.listProfiles('u1')).map((p) => p.id)).toEqual(['p1']);
    expect(await store.deleteProfile('p1', 'u1')).toBe(true);
    expect(await store.listProfiles('u1')).toEqual([]);

    await store.createDocument({ id: 'd1', userId: 'u1', name: 'cv.txt', size: 10, chunks: 1, text: 'Node.js' });
    expect((await store.listDocuments('u1')).map((d) => d.id)).toEqual(['d1']);

    const session = await store.createSession({ id: 's1', userId: 'u1', mode: 'assist', startedAt: new Date().toISOString(), turns: [] });
    expect(session.turns).toEqual([]);
    await store.addTurn('s1', { id: 't1', original: 'Tell me about yourself', translation: 'Conte-me sobre você', answer: 'Resposta' });
    const sessions = await store.listSessions('u1');
    expect(sessions).toHaveLength(1);
    expect(sessions[0].turns).toHaveLength(1);
    expect(sessions[0].turns[0].original).toBe('Tell me about yourself');
    expect(await store.deleteSession('s1', 'u1')).toBe(true);
    expect(await store.listSessions('u1')).toEqual([]);
  });

  it('refresh token: cria, encontra, revoga e revoga todos', async () => {
    const token = 'refresh-token-teste';
    await store.createRefreshToken({ userId: 'u1', tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 3600000) });
    const rec = await store.findRefreshToken(hashToken(token));
    expect(rec?.userId).toBe('u1');
    expect(rec?.revokedAt).toBeNull();
    await store.revokeRefreshToken(hashToken(token));
    expect((await store.findRefreshToken(hashToken(token)))?.revokedAt).toBeTruthy();

    await store.createRefreshToken({ userId: 'u1', tokenHash: hashToken('outro'), expiresAt: new Date(Date.now() + 3600000) });
    await store.revokeAllRefreshTokens('u1');
    expect((await store.findRefreshToken(hashToken('outro')))?.revokedAt).toBeTruthy();
  });

  it('workspaces, memberships e deleteAccount removem tudo do usuário', async () => {
    await store.createUser({ id: 'u1', email: 'a@b.com', name: 'Ana', passwordHash: 'hash' });
    await store.createWorkspace({ id: 'w1', name: 'My Workspace', ownerId: 'u1' });
    await store.addMembership({ id: 'm1', userId: 'u1', workspaceId: 'w1', role: 'owner' });
    expect(await store.findMembership('w1', 'u1')).toMatchObject({ role: 'owner' });
    expect(await store.listWorkspaces('u1')).toMatchObject([{ id: 'w1', name: 'My Workspace', role: 'owner' }]);
    await store.createProfile({ id: 'p1', userId: 'u1', name: 'Dev', context: '' });
    await store.deleteAccount('u1');
    expect(await store.findUserById('u1')).toBeUndefined();
    expect(await store.listProfiles('u1')).toEqual([]);
    expect(await store.listWorkspaces('u1')).toEqual([]);
  });
});

describe('createStore — fallback automático para JSON', () => {
  it('sem DATABASE_URL usa JsonStore; com Postgres inacessível também cai para JSON', async () => {
    const prev = process.env.DATABASE_URL;
    try {
      delete process.env.DATABASE_URL;
      const json = await createStore();
      expect(json.kind).toBe('json');
      await json.close();

      process.env.DATABASE_URL = 'postgres://copilot:copilot@127.0.0.1:1/copilot';
      const fallback = await createStore();
      expect(fallback.kind).toBe('json');
      await fallback.close();
    } finally {
      if (prev === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = prev;
    }
  }, 30000);
});
