import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { and, eq } from 'drizzle-orm';
import * as schema from './schema.js';
import type { Row } from './store.js';

// Fase 4 — LGPD: consentimento de captura de áudio (art. 8º).
// POST /api/v1/consent/audio registra o aceite com timestamp, escopo e
// versão da política; GET /api/v1/consent lista; POST
// /api/v1/consent/:id/revoke revoga (a revogação fica registrada —
// revokedAt — em vez de apagar o histórico, art. 8º, § 5º).
//
// Persistência: tabela consent_records (schema.ts, drizzle/0004_consent.sql).
// Com DATABASE_URL usa o Postgres via Drizzle; sem ele, usa um sidecar
// JSON (consent.json, ao lado do DATA_FILE). store.ts NÃO foi tocado.

export const CURRENT_POLICY_VERSION = '1.0';

type ConsentJson = { consents: Row[] };

function consentFile(): string {
  if (process.env.CONSENT_DATA_FILE) return process.env.CONSENT_DATA_FILE;
  const base = process.env.DATA_FILE || './data/local.json';
  return path.join(path.dirname(base), 'consent.json');
}

async function readConsentJson(): Promise<ConsentJson> {
  try {
    const raw = JSON.parse(await readFile(consentFile(), 'utf8')) as Partial<ConsentJson>;
    return { consents: Array.isArray(raw.consents) ? raw.consents : [] };
  } catch {
    return { consents: [] };
  }
}

async function writeConsentJson(db: ConsentJson): Promise<void> {
  await mkdir(path.dirname(consentFile()), { recursive: true });
  await writeFile(consentFile(), JSON.stringify(db, null, 2));
}

let consentQueue: Promise<unknown> = Promise.resolve();
function runConsentExclusive<T>(fn: () => Promise<T>): Promise<T> {
  const run = consentQueue.then(fn, fn);
  consentQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

let pgPool: Pool | undefined;
let pgProbe: boolean | undefined;
function getPool(): Pool {
  pgPool ??= new Pool({ connectionString: process.env.DATABASE_URL, max: 5 });
  return pgPool;
}
function pgDb() {
  return drizzle(getPool(), { schema });
}
async function usePostgres(): Promise<boolean> {
  if (!process.env.DATABASE_URL) return false;
  if (pgProbe !== undefined) return pgProbe;
  try {
    await getPool().query('SELECT 1');
    pgProbe = true;
  } catch {
    pgProbe = false;
  }
  return pgProbe;
}

const iso = (d: Date | string | null | undefined): string | null | undefined =>
  d ? (d instanceof Date ? d.toISOString() : d) : d ?? null;

function mapConsentRow(r: Row): Row {
  return {
    id: r.id,
    userId: r.userId,
    scope: r.scope,
    granted: r.granted,
    policyVersion: r.policyVersion,
    grantedAt: iso(r.grantedAt),
    revokedAt: iso(r.revokedAt),
    createdAt: iso(r.createdAt),
  };
}

export async function listConsentRecords(userId: string): Promise<Row[]> {
  if (await usePostgres()) {
    const rows = await pgDb().select().from(schema.consentRecords)
      .where(eq(schema.consentRecords.userId, userId));
    return rows.map((r) => mapConsentRow(r as unknown as Row));
  }
  const db = await readConsentJson();
  return db.consents
    .filter((c) => c.userId === userId)
    .sort((a, b) => String(b.grantedAt ?? b.createdAt ?? '').localeCompare(String(a.grantedAt ?? a.createdAt ?? '')))
    .map((c) => ({ ...c }));
}

/** Consentimento ativo mais recente de um escopo (ou undefined). */
export async function activeConsent(userId: string, scope = 'audio_capture'): Promise<Row | undefined> {
  const items = await listConsentRecords(userId);
  return items.find((c) => c.scope === scope && c.granted && !c.revokedAt);
}

// Piloto EN→PT-BR (Etapa 2) — gate de consentimento: a versão da política
// aceita precisa ser a atual ou mais recente. Aceitar uma versão mais
// recente vale (o usuário aceitou termos pelo menos tão atuais quanto os
// vigentes); aceitar uma versão antiga não vale — é preciso aceitar de
// novo a política atual.
export function isPolicyVersionCurrent(version: string, current = CURRENT_POLICY_VERSION): boolean {
  const parse = (v: string): number[] => v.split('.').map((p) => Number.parseInt(p, 10) || 0);
  const a = parse(version);
  const b = parse(current);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d > 0;
  }
  return true;
}

/**
 * Consentimento de captura válido: existe um registro do escopo, ativo
 * (granted e sem revokedAt), com a versão da política atual ou mais
 * recente. É o gate usado antes de criar sessão de streaming, emitir
 * ticket de áudio e aceitar conexões WS — sem ele, nada captura.
 */
export async function hasValidAudioConsent(userId: string, scope = 'audio_capture'): Promise<boolean> {
  const items = await listConsentRecords(userId);
  return items.some(
    (c) => c.scope === scope && c.granted && !c.revokedAt && isPolicyVersionCurrent(String(c.policyVersion ?? '')),
  );
}

export async function createConsentRecord(
  userId: string,
  input: { scope?: string; policyVersion?: string },
): Promise<Row> {
  const scope = input.scope ?? 'audio_capture';
  const policyVersion = input.policyVersion ?? CURRENT_POLICY_VERSION;
  if (await usePostgres()) {
    const [r] = await pgDb().insert(schema.consentRecords).values({
      id: randomUUID(), userId, scope, granted: true, policyVersion,
    }).returning();
    return mapConsentRow(r as unknown as Row);
  }
  return runConsentExclusive(async () => {
    const db = await readConsentJson();
    const now = new Date().toISOString();
    const rec: Row = {
      id: randomUUID(), userId, scope, granted: true, policyVersion,
      grantedAt: now, revokedAt: null, createdAt: now,
    };
    db.consents.push(rec);
    await writeConsentJson(db);
    return { ...rec };
  });
}

export async function revokeConsentRecord(id: string, userId: string): Promise<Row | undefined> {
  if (await usePostgres()) {
    // id + userId no WHERE: revogar o consentimento de outro usuário não
    // pode nem tocar a linha (returning vazio => 404 no handler).
    const [r] = await pgDb().update(schema.consentRecords)
      .set({ granted: false, revokedAt: new Date() })
      .where(and(eq(schema.consentRecords.id, id), eq(schema.consentRecords.userId, userId)))
      .returning();
    if (!r) return undefined;
    return mapConsentRow(r as unknown as Row);
  }
  return runConsentExclusive(async () => {
    const db = await readConsentJson();
    const rec = db.consents.find((c) => c.id === id && c.userId === userId);
    if (!rec) return undefined;
    if (!rec.revokedAt) {
      rec.granted = false;
      rec.revokedAt = new Date().toISOString();
      await writeConsentJson(db);
    }
    return { ...rec };
  });
}

/** Apaga os consentimentos de um usuário (usado pelo DELETE /me). */
export async function deleteConsentData(userId: string): Promise<void> {
  if (await usePostgres()) {
    await pgDb().delete(schema.consentRecords).where(eq(schema.consentRecords.userId, userId));
    return;
  }
  await runConsentExclusive(async () => {
    const db = await readConsentJson();
    db.consents = db.consents.filter((c) => c.userId !== userId);
    await writeConsentJson(db);
  });
}

// Alias usado pelo export da plataforma (GET /api/v1/export).
export const listConsents = listConsentRecords;

const consentBody = z.object({
  scope: z.string().min(1).max(100).default('audio_capture'),
  policyVersion: z.string().min(1).max(20).optional(),
});

export async function registerLgpd(app: FastifyInstance): Promise<void> {
  const actor = (req: { actor?: Row }): Row => req.actor as Row;

  app.post('/api/v1/consent/audio', async (req, reply) => {
    const b = consentBody.parse(req.body);
    const rec = await createConsentRecord(actor(req as never).id, b);
    return reply.code(201).send(rec);
  });

  app.get('/api/v1/consent', async (req) => {
    return { items: await listConsentRecords(actor(req as never).id) };
  });

  app.post('/api/v1/consent/:id/revoke', async (req, reply) => {
    const rec = await revokeConsentRecord((req.params as { id: string }).id, actor(req as never).id);
    if (!rec) return reply.code(404).send({ error: 'NOT_FOUND' });
    return rec;
  });
}
