import { createHash } from 'node:crypto';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { eq, and, isNull } from 'drizzle-orm';
import * as schema from './schema.js';

// Fase 1 — persistência com duas implementações e a mesma interface.
// JsonStore: comportamento original (arquivo JSON local, escrita em fila).
// DbStore: PostgreSQL via Drizzle (tabelas em schema.ts).
// createStore() usa Postgres quando DATABASE_URL existe e responde;
// qualquer falha (ou ausência da variável) cai para JSON sem quebrar o demo.

export type Row = Record<string, any>;

export interface Store {
  kind: 'json' | 'postgres';
  ping(): Promise<boolean>;
  close(): Promise<void>;
  findUserByEmail(email: string): Promise<Row | undefined>;
  findUserById(id: string): Promise<Row | undefined>;
  createUser(user: Row): Promise<Row>;
  createRefreshToken(rec: { userId: string; tokenHash: string; expiresAt: Date; userAgent?: string; ip?: string }): Promise<void>;
  findRefreshToken(tokenHash: string): Promise<Row | undefined>;
  revokeRefreshToken(tokenHash: string): Promise<void>;
  revokeAllRefreshTokens(userId: string): Promise<void>;
  listProfiles(userId: string): Promise<Row[]>;
  createProfile(profile: Row): Promise<Row>;
  deleteProfile(id: string, userId: string): Promise<boolean>;
  listDocuments(userId: string): Promise<Row[]>;
  createDocument(doc: Row): Promise<Row>;
  deleteDocument(id: string, userId: string): Promise<boolean>;
  // Fase 3 — chunks persistidos no upload (chunkText de rag.ts).
  // JsonStore guarda os chunks; DbStore insere em document_chunks
  // (embedding NULL até haver provider de embeddings).
  createDocumentChunks(documentId: string, chunks: string[]): Promise<Row[]>;
  // Fase 4 — persiste os embeddings dos chunks (por chunkIndex, na ordem
  // devolvida por embedChunks). Entradas null são ignoradas (embedding
  // continua NULL). Sem provider, nunca é chamado com vetores.
  updateDocumentChunkEmbeddings(documentId: string, embeddings: (number[] | null)[]): Promise<void>;
  // Fase 2 — chunks de um documento para o RAG. JsonStore devolve os
  // chunks salvos e deriva do texto só para documentos antigos sem
  // chunks persistidos; DbStore lê document_chunks.
  listDocumentChunks(documentId: string): Promise<Row[]>;
  listSessions(userId: string): Promise<Row[]>;
  // Fase 3 — detalhe, busca e encerramento de sessão.
  getSession(id: string, userId: string): Promise<Row | undefined>;
  searchSessions(userId: string, filters: { q?: string; profileId?: string; from?: string; to?: string }): Promise<Row[]>;
  endSession(id: string, userId: string): Promise<Row | undefined>;
  // Fase 3 — atualização parcial de perfil.
  updateProfile(id: string, userId: string, patch: Row): Promise<Row | undefined>;
  createSession(session: Row): Promise<Row>;
  addTurn(sessionId: string, turn: Row): Promise<void>;
  deleteSession(id: string, userId: string): Promise<boolean>;
  createWorkspace(ws: Row): Promise<Row>;
  listWorkspaces(userId: string): Promise<Row[]>;
  listMemberships(userId: string): Promise<Row[]>;
  addMembership(m: Row): Promise<void>;
  findMembership(workspaceId: string, userId: string): Promise<Row | undefined>;
  listIntegrations(userId: string): Promise<Row[]>;
  createIntegration(x: Row): Promise<Row>;
  createWebhook(x: Row): Promise<Row>;
  audit(userId: string, event: string): Promise<void>;
  listAudit(userId: string): Promise<Row[]>;
  deleteAccount(userId: string): Promise<void>;
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export interface SessionFilters { q?: string; profileId?: string; from?: string; to?: string }

/** Filtro de sessões compartilhado por JsonStore e DbStore (mesma semântica).
 * q: substring case-insensitive em original/translation/answer de qualquer
 * turno; profileId: igualdade exata; from/to: startedAt dentro do intervalo
 * (ISO, inclusivo; datas inválidas são ignoradas). */
export function filterSessions(sessions: Row[], filters: SessionFilters): Row[] {
  const q = filters.q?.toLowerCase();
  const parseDate = (v?: string) => {
    if (!v) return null;
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d;
  };
  const from = parseDate(filters.from);
  const to = parseDate(filters.to);
  return sessions.filter((s) => {
    if (filters.profileId && s.profileId !== filters.profileId) return false;
    if (from && new Date(s.startedAt) < from) return false;
    if (to && new Date(s.startedAt) > to) return false;
    if (q) {
      const hit = (s.turns || []).some((t: Row) =>
        [t.original, t.translation, t.answer].some((v: unknown) => typeof v === 'string' && v.toLowerCase().includes(q)));
      if (!hit) return false;
    }
    return true;
  });
}

type Db = {
  users: Row[]; profiles: Row[]; documents: Row[]; documentChunks: Row[]; sessions: Row[];
  workspaces: Row[]; memberships: Row[]; integrations: Row[]; webhooks: Row[];
  audit: Row[]; refreshTokens: Row[];
};
const emptyDb = (): Db => ({
  users: [], profiles: [], documents: [], documentChunks: [], sessions: [], workspaces: [],
  memberships: [], integrations: [], webhooks: [], audit: [], refreshTokens: [],
});

export class JsonStore implements Store {
  readonly kind = 'json' as const;
  private file: string;
  private db: Db = emptyDb();
  private loaded: Promise<void>;
  private writeQueue = Promise.resolve();

  constructor(file?: string) {
    const f = file || process.env.DATA_FILE || './data/local.json';
    this.file = f;
    this.loaded = (async () => {
      try { this.db = { ...emptyDb(), ...JSON.parse(await readFile(f, 'utf8')) }; } catch { /* arquivo ausente = banco vazio */ }
    })();
  }

  private persist() {
    this.writeQueue = this.writeQueue.then(async () => {
      await mkdir(path.dirname(this.file), { recursive: true });
      await writeFile(this.file, JSON.stringify(this.db, null, 2));
    });
    return this.writeQueue;
  }

  async ping() { await this.loaded; return true; }
  async close() { await this.writeQueue; }

  async findUserByEmail(email: string) { await this.loaded; return this.db.users.find((x) => x.email === email); }
  async findUserById(id: string) { await this.loaded; return this.db.users.find((x) => x.id === id); }
  async createUser(user: Row) { await this.loaded; this.db.users.push(user); await this.persist(); return user; }

  async createRefreshToken(rec: { userId: string; tokenHash: string; expiresAt: Date; userAgent?: string; ip?: string }) {
    await this.loaded;
    this.db.refreshTokens.push({ id: randomUUID(), ...rec, expiresAt: rec.expiresAt.toISOString(), revokedAt: null, createdAt: new Date().toISOString() });
    await this.persist();
  }
  async findRefreshToken(tokenHash: string) { await this.loaded; return this.db.refreshTokens.find((x) => x.tokenHash === tokenHash); }
  async revokeRefreshToken(tokenHash: string) {
    await this.loaded;
    const r = this.db.refreshTokens.find((x) => x.tokenHash === tokenHash);
    if (r && !r.revokedAt) { r.revokedAt = new Date().toISOString(); await this.persist(); }
  }
  async revokeAllRefreshTokens(userId: string) {
    await this.loaded;
    let changed = false;
    for (const r of this.db.refreshTokens) if (r.userId === userId && !r.revokedAt) { r.revokedAt = new Date().toISOString(); changed = true; }
    if (changed) await this.persist();
  }

  async listProfiles(userId: string) { await this.loaded; return this.db.profiles.filter((x) => x.userId === userId); }
  async createProfile(p: Row) { await this.loaded; this.db.profiles.push(p); await this.persist(); return p; }
  async updateProfile(id: string, userId: string, patch: Row) {
    await this.loaded;
    const p = this.db.profiles.find((x) => x.id === id && x.userId === userId);
    if (!p) return undefined;
    for (const k of ['name', 'context', 'targetLang', 'tone']) if (patch[k] !== undefined) p[k] = patch[k];
    await this.persist();
    return { ...p };
  }
  async deleteProfile(id: string, userId: string) {
    await this.loaded;
    const before = this.db.profiles.length;
    this.db.profiles = this.db.profiles.filter((x) => !(x.id === id && x.userId === userId));
    if (this.db.profiles.length !== before) { await this.persist(); return true; }
    return false;
  }

  async listDocuments(userId: string) { await this.loaded; return this.db.documents.filter((x) => x.userId === userId); }
  async createDocument(d: Row) { await this.loaded; this.db.documents.push(d); await this.persist(); return d; }
  async createDocumentChunks(documentId: string, chunks: string[]) {
    await this.loaded;
    const rows = chunks.map((chunk, chunkIndex) => ({ id: `${documentId}-chunk-${chunkIndex}`, documentId, chunkIndex, chunk, embedding: null }));
    // Reindexação substitui os chunks anteriores do documento.
    this.db.documentChunks = (this.db.documentChunks || []).filter((x) => x.documentId !== documentId);
    this.db.documentChunks.push(...rows);
    await this.persist();
    return rows;
  }
  async updateDocumentChunkEmbeddings(documentId: string, embeddings: (number[] | null)[]) {
    await this.loaded;
    let changed = false;
    embeddings.forEach((embedding, chunkIndex) => {
      if (!embedding) return;
      const row = (this.db.documentChunks || []).find(
        (x) => x.documentId === documentId && x.chunkIndex === chunkIndex,
      );
      if (row) {
        row.embedding = embedding;
        changed = true;
      }
    });
    if (changed) await this.persist();
  }
  async listDocumentChunks(documentId: string) {
    await this.loaded;
    const saved = (this.db.documentChunks || [])
      .filter((x) => x.documentId === documentId)
      .sort((a, b) => a.chunkIndex - b.chunkIndex);
    if (saved.length > 0) return saved;
    // Fallback: documentos antigos, sem chunks salvos — deriva do texto.
    const doc = this.db.documents.find((x) => x.id === documentId);
    if (!doc || !doc.text) return [];
    const chunks = (doc.text.match(/[\s\S]{1,1000}/g) || []);
    return chunks.map((chunk: string, chunkIndex: number) => ({ id: `${documentId}-chunk-${chunkIndex}`, documentId, chunkIndex, chunk, embedding: null }));
  }
  async deleteDocument(id: string, userId: string) {
    await this.loaded;
    const before = this.db.documents.length;
    this.db.documents = this.db.documents.filter((x) => !(x.id === id && x.userId === userId));
    if (this.db.documents.length !== before) {
      this.db.documentChunks = (this.db.documentChunks || []).filter((x) => x.documentId !== id);
      await this.persist();
      return true;
    }
    return false;
  }

  async listSessions(userId: string) { await this.loaded; return this.db.sessions.filter((x) => x.userId === userId); }
  async getSession(id: string, userId: string) {
    await this.loaded;
    return this.db.sessions.find((x) => x.id === id && x.userId === userId);
  }
  async searchSessions(userId: string, filters: SessionFilters) {
    await this.loaded;
    return filterSessions(this.db.sessions.filter((x) => x.userId === userId), filters);
  }
  async endSession(id: string, userId: string) {
    await this.loaded;
    const s = this.db.sessions.find((x) => x.id === id && x.userId === userId);
    if (!s) return undefined;
    s.endedAt = new Date().toISOString();
    await this.persist();
    return s;
  }
  async createSession(s: Row) { await this.loaded; this.db.sessions.push(s); await this.persist(); return s; }
  async addTurn(sessionId: string, turn: Row) {
    await this.loaded;
    const s = this.db.sessions.find((x) => x.id === sessionId);
    if (s) { (s.turns ||= []).push(turn); await this.persist(); }
  }
  async deleteSession(id: string, userId: string) {
    await this.loaded;
    const before = this.db.sessions.length;
    this.db.sessions = this.db.sessions.filter((x) => !(x.id === id && x.userId === userId));
    if (this.db.sessions.length !== before) { await this.persist(); return true; }
    return false;
  }

  async createWorkspace(w: Row) { await this.loaded; this.db.workspaces.push(w); await this.persist(); return w; }
  async listWorkspaces(userId: string) {
    await this.loaded;
    return this.db.memberships.filter((m) => m.userId === userId)
      .map((m) => ({ ...this.db.workspaces.find((w) => w.id === m.workspaceId), role: m.role }));
  }
  async listMemberships(userId: string) { await this.loaded; return this.db.memberships.filter((m) => m.userId === userId); }
  async addMembership(m: Row) { await this.loaded; this.db.memberships.push(m); await this.persist(); }
  async findMembership(workspaceId: string, userId: string) {
    await this.loaded;
    return this.db.memberships.find((m) => m.workspaceId === workspaceId && m.userId === userId);
  }

  async listIntegrations(userId: string) { await this.loaded; return this.db.integrations.filter((x) => x.userId === userId); }
  async createIntegration(x: Row) { await this.loaded; this.db.integrations.push(x); await this.persist(); return x; }
  async createWebhook(x: Row) { await this.loaded; this.db.webhooks.push(x); await this.persist(); return x; }
  async audit(userId: string, event: string) {
    await this.loaded;
    this.db.audit.push({ id: randomUUID(), userId, event, at: new Date().toISOString() });
    await this.persist();
  }
  async listAudit(userId: string) { await this.loaded; return this.db.audit.filter((x) => x.userId === userId); }

  async deleteAccount(userId: string) {
    await this.loaded;
    const docIds = new Set(this.db.documents.filter((x) => x.userId === userId).map((x) => x.id));
    this.db.documentChunks = (this.db.documentChunks || []).filter((x) => !docIds.has(x.documentId));
    for (const key of ['profiles', 'documents', 'sessions', 'integrations', 'webhooks', 'audit'] as const)
      this.db[key] = this.db[key].filter((x) => x.userId !== userId);
    this.db.memberships = this.db.memberships.filter((x) => x.userId !== userId);
    this.db.refreshTokens = this.db.refreshTokens.filter((x) => x.userId !== userId);
    this.db.users = this.db.users.filter((x) => x.id !== userId);
    await this.persist();
  }
}

const iso = (d: Date | string | null | undefined): string | undefined =>
  d ? (d instanceof Date ? d.toISOString() : d) : undefined;

export class DbStore implements Store {
  readonly kind = 'postgres' as const;
  private pool: Pool;
  private db: ReturnType<typeof drizzle<typeof schema>>;

  constructor(connectionString: string) {
    this.pool = new Pool({ connectionString, max: 5 });
    this.db = drizzle(this.pool, { schema });
  }

  async ping() { await this.pool.query('SELECT 1'); return true; }
  async close() { await this.pool.end(); }

  async findUserByEmail(email: string) {
    const [u] = await this.db.select().from(schema.users).where(eq(schema.users.email, email));
    return u ? { id: u.id, email: u.email, name: u.name, passwordHash: u.passwordHash, createdAt: iso(u.createdAt) } : undefined;
  }
  async findUserById(id: string) {
    const [u] = await this.db.select().from(schema.users).where(eq(schema.users.id, id));
    return u ? { id: u.id, email: u.email, name: u.name, passwordHash: u.passwordHash, createdAt: iso(u.createdAt) } : undefined;
  }
  async createUser(user: Row) {
    await this.db.insert(schema.users).values({ id: user.id, email: user.email, passwordHash: user.passwordHash, name: user.name ?? null });
    return user;
  }

  async createRefreshToken(rec: { userId: string; tokenHash: string; expiresAt: Date; userAgent?: string; ip?: string }) {
    await this.db.insert(schema.refreshTokens).values({
      userId: rec.userId, tokenHash: rec.tokenHash, expiresAt: rec.expiresAt,
      userAgent: rec.userAgent ?? null, ip: rec.ip ?? null,
    });
  }
  async findRefreshToken(tokenHash: string) {
    const [r] = await this.db.select().from(schema.refreshTokens).where(eq(schema.refreshTokens.tokenHash, tokenHash));
    return r ? { id: r.id, userId: r.userId, tokenHash: r.tokenHash, expiresAt: iso(r.expiresAt), revokedAt: iso(r.revokedAt), createdAt: iso(r.createdAt) } : undefined;
  }
  async revokeRefreshToken(tokenHash: string) {
    await this.db.update(schema.refreshTokens).set({ revokedAt: new Date() })
      .where(and(eq(schema.refreshTokens.tokenHash, tokenHash), isNull(schema.refreshTokens.revokedAt)));
  }
  async revokeAllRefreshTokens(userId: string) {
    await this.db.update(schema.refreshTokens).set({ revokedAt: new Date() })
      .where(and(eq(schema.refreshTokens.userId, userId), isNull(schema.refreshTokens.revokedAt)));
  }

  private mapProfile(p: typeof schema.profiles.$inferSelect): Row {
    return { id: p.id, userId: p.userId, workspaceId: p.workspaceId, name: p.name, context: p.context, targetLang: p.targetLang, tone: p.tone, createdAt: iso(p.createdAt) };
  }
  async listProfiles(userId: string) {
    const rows = await this.db.select().from(schema.profiles).where(eq(schema.profiles.userId, userId));
    return rows.map((p) => this.mapProfile(p));
  }
  async createProfile(p: Row) {
    await this.db.insert(schema.profiles).values({ id: p.id, userId: p.userId, workspaceId: p.workspaceId ?? null, name: p.name, context: p.context ?? '', targetLang: p.targetLang ?? 'pt-BR', tone: p.tone ?? 'neutral' });
    return p;
  }
  async updateProfile(id: string, userId: string, patch: Row) {
    const sets: { name?: string; context?: string; targetLang?: string; tone?: string } = {};
    if (patch.name !== undefined) sets.name = patch.name;
    if (patch.context !== undefined) sets.context = patch.context;
    if (patch.targetLang !== undefined) sets.targetLang = patch.targetLang;
    if (patch.tone !== undefined) sets.tone = patch.tone;
    if (Object.keys(sets).length === 0) {
      const [p] = await this.db.select().from(schema.profiles).where(and(eq(schema.profiles.id, id), eq(schema.profiles.userId, userId)));
      return p ? this.mapProfile(p) : undefined;
    }
    const [p] = await this.db.update(schema.profiles).set(sets)
      .where(and(eq(schema.profiles.id, id), eq(schema.profiles.userId, userId))).returning();
    return p ? this.mapProfile(p) : undefined;
  }
  async deleteProfile(id: string, userId: string) {
    const r = await this.db.delete(schema.profiles).where(and(eq(schema.profiles.id, id), eq(schema.profiles.userId, userId))).returning({ id: schema.profiles.id });
    return r.length > 0;
  }

  async listDocuments(userId: string) {
    const rows = await this.db.select().from(schema.documents).where(eq(schema.documents.userId, userId));
    return rows.map((d) => ({ id: d.id, userId: d.userId, workspaceId: d.workspaceId, name: d.name, size: d.size, chunks: d.chunks, text: d.text, createdAt: iso(d.createdAt) }));
  }
  async listDocumentChunks(documentId: string) {
    const rows = await this.db.select().from(schema.documentChunks)
      .where(eq(schema.documentChunks.documentId, documentId))
      .orderBy(schema.documentChunks.chunkIndex);
    return rows.map((c) => ({ id: c.id, documentId: c.documentId, chunkIndex: c.chunkIndex, chunk: c.chunk, embedding: c.embedding ?? null }));
  }
  async createDocumentChunks(documentId: string, chunks: string[]) {
    if (chunks.length === 0) return [];
    const rows = chunks.map((chunk, chunkIndex) => ({ id: randomUUID(), documentId, chunkIndex, chunk, embedding: null }));
    await this.db.insert(schema.documentChunks).values(
      rows.map(({ id, documentId: d, chunkIndex: i, chunk: c }) => ({ id, documentId: d, chunkIndex: i, chunk: c })));
    return rows;
  }
  async updateDocumentChunkEmbeddings(documentId: string, embeddings: (number[] | null)[]) {
    for (let chunkIndex = 0; chunkIndex < embeddings.length; chunkIndex++) {
      const embedding = embeddings[chunkIndex];
      if (!embedding) continue;
      await this.db
        .update(schema.documentChunks)
        .set({ embedding })
        .where(
          and(
            eq(schema.documentChunks.documentId, documentId),
            eq(schema.documentChunks.chunkIndex, chunkIndex),
          ),
        );
    }
  }
  async createDocument(d: Row) {
    await this.db.insert(schema.documents).values({ id: d.id, userId: d.userId, workspaceId: d.workspaceId ?? null, name: d.name, size: d.size, chunks: d.chunks, text: d.text });
    return d;
  }
  async deleteDocument(id: string, userId: string) {
    // Cascade já existe no schema (document_chunks.document_id ON DELETE
    // CASCADE); o delete explícito garante a remoção mesmo assim.
    await this.db.delete(schema.documentChunks).where(eq(schema.documentChunks.documentId, id));
    const r = await this.db.delete(schema.documents).where(and(eq(schema.documents.id, id), eq(schema.documents.userId, userId))).returning({ id: schema.documents.id });
    return r.length > 0;
  }

  private mapTurn(x: typeof schema.turns.$inferSelect): Row {
    return { id: x.id, original: x.original, translation: x.translation, answer: x.answer, latencyMs: x.latencyMs, speaker: x.speaker, confidence: x.confidence, createdAt: iso(x.createdAt) };
  }
  private async turnsOf(sessionId: string): Promise<Row[]> {
    const t = await this.db.select().from(schema.turns).where(eq(schema.turns.sessionId, sessionId)).orderBy(schema.turns.createdAt);
    return t.map((x) => this.mapTurn(x));
  }
  private mapSession(s: typeof schema.sessions.$inferSelect, turns: Row[]): Row {
    const { meta, ...rest } = s as unknown as Row;
    return {
      ...rest, ...(meta || {}),
      startedAt: iso(s.startedAt), endedAt: iso(s.endedAt), turns,
    };
  }
  async listSessions(userId: string) {
    const rows = await this.db.select().from(schema.sessions).where(eq(schema.sessions.userId, userId)).orderBy(schema.sessions.startedAt);
    return Promise.all(rows.map(async (s) => this.mapSession(s, await this.turnsOf(s.id))));
  }
  async getSession(id: string, userId: string) {
    const [s] = await this.db.select().from(schema.sessions)
      .where(and(eq(schema.sessions.id, id), eq(schema.sessions.userId, userId)));
    if (!s) return undefined;
    return this.mapSession(s, await this.turnsOf(s.id));
  }
  async searchSessions(userId: string, filters: SessionFilters) {
    return filterSessions(await this.listSessions(userId), filters);
  }
  async endSession(id: string, userId: string) {
    const [s] = await this.db.update(schema.sessions).set({ endedAt: new Date() })
      .where(and(eq(schema.sessions.id, id), eq(schema.sessions.userId, userId))).returning();
    if (!s) return undefined;
    return this.mapSession(s, await this.turnsOf(s.id));
  }
  async createSession(s: Row) {
    const { id, userId, profileId, workspaceId, mode, consent, storeTranscript, startedAt, endedAt, turns: _t, ...meta } = s;
    await this.db.insert(schema.sessions).values({
      id, userId, profileId: profileId ?? null, workspaceId: workspaceId ?? null,
      mode: mode ?? 'assist', consent: !!consent, storeTranscript: !!storeTranscript,
      startedAt: startedAt ? new Date(startedAt) : new Date(), endedAt: endedAt ? new Date(endedAt) : null,
      meta: meta as Record<string, unknown>,
    });
    return { ...s, turns: [] };
  }
  async addTurn(sessionId: string, turn: Row) {
    await this.db.insert(schema.turns).values({
      id: turn.id, sessionId, original: turn.original ?? null,
      translation: turn.translation ?? null, answer: turn.answer ?? null,
      latencyMs: turn.latencyMs ?? null,
      speaker: turn.speaker ?? null, confidence: turn.confidence ?? null,
    });
  }
  async deleteSession(id: string, userId: string) {
    const r = await this.db.delete(schema.sessions).where(and(eq(schema.sessions.id, id), eq(schema.sessions.userId, userId))).returning({ id: schema.sessions.id });
    return r.length > 0;
  }

  async createWorkspace(w: Row) {
    await this.db.insert(schema.workspaces).values({ id: w.id, name: w.name, ownerId: w.ownerId });
    return w;
  }
  async listWorkspaces(userId: string) {
    const rows = await this.db.select().from(schema.memberships).where(eq(schema.memberships.userId, userId));
    return Promise.all(rows.map(async (m) => {
      const [w] = await this.db.select().from(schema.workspaces).where(eq(schema.workspaces.id, m.workspaceId));
      return { ...(w ? { id: w.id, name: w.name, ownerId: w.ownerId, createdAt: iso(w.createdAt) } : { id: m.workspaceId }), role: m.role };
    }));
  }
  async listMemberships(userId: string) {
    const rows = await this.db.select().from(schema.memberships).where(eq(schema.memberships.userId, userId));
    return rows.map((m) => ({ id: m.id, userId: m.userId, workspaceId: m.workspaceId, role: m.role }));
  }
  async addMembership(m: Row) {
    await this.db.insert(schema.memberships).values({ id: m.id, userId: m.userId, workspaceId: m.workspaceId, role: m.role }).onConflictDoNothing();
  }
  async findMembership(workspaceId: string, userId: string) {
    const [m] = await this.db.select().from(schema.memberships)
      .where(and(eq(schema.memberships.workspaceId, workspaceId), eq(schema.memberships.userId, userId)));
    return m ? { id: m.id, userId: m.userId, workspaceId: m.workspaceId, role: m.role } : undefined;
  }

  async listIntegrations(userId: string) {
    const rows = await this.db.select().from(schema.integrations).where(eq(schema.integrations.userId, userId));
    return rows.map((x) => ({ id: x.id, userId: x.userId, provider: x.provider, enabled: x.enabled, status: x.status, createdAt: iso(x.createdAt) }));
  }
  async createIntegration(x: Row) {
    await this.db.insert(schema.integrations).values({ id: x.id, userId: x.userId, provider: x.provider, enabled: !!x.enabled, status: x.status ?? 'mock-needs-oauth' });
    return x;
  }
  async createWebhook(x: Row) {
    await this.db.insert(schema.webhooks).values({ id: x.id, userId: x.userId, url: x.url, event: x.event, status: x.status ?? 'mock-not-delivering' });
    return x;
  }
  async audit(userId: string, event: string) {
    await this.db.insert(schema.auditEvents).values({ userId, event });
  }
  async listAudit(userId: string) {
    const rows = await this.db.select().from(schema.auditEvents).where(eq(schema.auditEvents.userId, userId)).orderBy(schema.auditEvents.createdAt);
    return rows.map((x) => ({ id: x.id, userId: x.userId, event: x.event, at: iso(x.createdAt) }));
  }

  async deleteAccount(userId: string) {
    await this.db.delete(schema.users).where(eq(schema.users.id, userId));
  }
}

let currentKind: 'json' | 'postgres' | 'unknown' = 'unknown';
export function getStoreKind(): 'json' | 'postgres' | 'unknown' { return currentKind; }

/** Postgres quando DATABASE_URL existe e responde; senão JSON local (demo nunca quebra). */
export async function createStore(): Promise<Store> {
  const url = process.env.DATABASE_URL;
  if (url) {
    const dbStore = new DbStore(url);
    try {
      await dbStore.ping();
      currentKind = 'postgres';
      return dbStore;
    } catch (err) {
      console.warn('[store] Postgres indisponível, usando JSON local:', (err as Error).message);
      await dbStore.close().catch(() => undefined);
    }
  }
  currentKind = 'json';
  return new JsonStore();
}
