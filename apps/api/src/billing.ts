import type { FastifyInstance } from 'fastify';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { z } from 'zod';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { eq, sql } from 'drizzle-orm';
import * as schema from './schema.js';
import { createStore, type Row, type Store } from './store.js';

// Fase 4 — cobrança (Stripe pronto para real) + limites por plano.
// Sem STRIPE_SECRET_KEY, tudo roda em modo mock: nenhum fetch à Stripe,
// nenhuma cobrança real. Com a chave, POST /billing/checkout cria uma
// Checkout Session real via fetch (sem expor a chave em logs/respostas).
// O webhook verifica a assinatura Stripe (HMAC SHA-256) quando
// STRIPE_WEBHOOK_SECRET está configurado.
//
// Persistência: tabelas subscriptions e usage_counters (schema.ts,
// drizzle/0003_billing.sql). Com DATABASE_URL usa o Postgres via Drizzle;
// sem ele, usa um sidecar JSON (billing.json, ao lado do DATA_FILE).
// store.ts NÃO foi tocado: a contagem de sessões/documentos/agentes é
// lida ao vivo do Store da plataforma (sessões do mês, documentos e
// perfis totais), e só os minutos de áudio usam usage_counters (ainda
// sem produtor — ver recordUsage()).

export type PlanId = 'free' | 'pro' | 'teams';
export type UsageKind = 'sessions' | 'audioMinutes' | 'documents' | 'agents';

export interface PlanLimits {
  sessionsPerMonth: number;
  audioMinutesPerMonth: number;
  documents: number;
  agents: number;
}

export interface Plan {
  id: PlanId;
  name: string;
  priceMonthly: number;
  currency: string;
  limits: PlanLimits;
}

// Preços mock em BRL (modo sem Stripe). Os preços reais vivem no Stripe;
// os price IDs entram por STRIPE_PRICE_PRO / STRIPE_PRICE_TEAMS.
export const PLANS: Record<PlanId, Plan> = {
  free: {
    id: 'free', name: 'Free', priceMonthly: 0, currency: 'BRL',
    limits: { sessionsPerMonth: 5, audioMinutesPerMonth: 30, documents: 3, agents: 1 },
  },
  pro: {
    id: 'pro', name: 'Pro', priceMonthly: 49, currency: 'BRL',
    limits: { sessionsPerMonth: 100, audioMinutesPerMonth: 600, documents: 50, agents: 5 },
  },
  teams: {
    id: 'teams', name: 'Teams', priceMonthly: 149, currency: 'BRL',
    limits: { sessionsPerMonth: 1000, audioMinutesPerMonth: 5000, documents: 500, agents: 25 },
  },
};

const LIMIT_KEY: Record<UsageKind, keyof PlanLimits> = {
  sessions: 'sessionsPerMonth',
  audioMinutes: 'audioMinutesPerMonth',
  documents: 'documents',
  agents: 'agents',
};

/** Período de uso atual, 'YYYY-MM' (UTC). */
export function currentPeriod(now = new Date()): string {
  return now.toISOString().slice(0, 7);
}

export function priceIdForPlan(planId: PlanId): string | undefined {
  if (planId === 'pro') return process.env.STRIPE_PRICE_PRO || undefined;
  if (planId === 'teams') return process.env.STRIPE_PRICE_TEAMS || undefined;
  return undefined;
}

export function planForPriceId(priceId: string | undefined | null): PlanId | undefined {
  if (!priceId) return undefined;
  if (process.env.STRIPE_PRICE_PRO && priceId === process.env.STRIPE_PRICE_PRO) return 'pro';
  if (process.env.STRIPE_PRICE_TEAMS && priceId === process.env.STRIPE_PRICE_TEAMS) return 'teams';
  return undefined;
}

// ---------------------------------------------------------------------------
// Persistência (subscriptions + usage_counters)
// ---------------------------------------------------------------------------

type BillingJson = { subscriptions: Row[]; usageCounters: Row[] };

function billingFile(): string {
  if (process.env.BILLING_DATA_FILE) return process.env.BILLING_DATA_FILE;
  const base = process.env.DATA_FILE || './data/local.json';
  return path.join(path.dirname(base), 'billing.json');
}

async function readBillingJson(): Promise<BillingJson> {
  try {
    const raw = JSON.parse(await readFile(billingFile(), 'utf8')) as Partial<BillingJson>;
    return {
      subscriptions: Array.isArray(raw.subscriptions) ? raw.subscriptions : [],
      usageCounters: Array.isArray(raw.usageCounters) ? raw.usageCounters : [],
    };
  } catch {
    return { subscriptions: [], usageCounters: [] };
  }
}

async function writeBillingJson(db: BillingJson): Promise<void> {
  await mkdir(path.dirname(billingFile()), { recursive: true });
  await writeFile(billingFile(), JSON.stringify(db, null, 2));
}

// Fila que serializa as operações de escrita no sidecar JSON, para que
// dois checkouts/webhooks concorrentes não percam a escrita um do outro.
let billingQueue: Promise<unknown> = Promise.resolve();
function runBillingExclusive<T>(fn: () => Promise<T>): Promise<T> {
  const run = billingQueue.then(fn, fn);
  billingQueue = run.then(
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

function mapSubscriptionRow(r: Row): Row {
  return {
    id: r.id,
    userId: r.userId,
    plan: r.plan,
    status: r.status,
    stripeCustomerId: r.stripeCustomerId ?? null,
    stripeSubscriptionId: r.stripeSubscriptionId ?? null,
    currentPeriodEnd: iso(r.currentPeriodEnd),
    createdAt: iso(r.createdAt),
    updatedAt: iso(r.updatedAt),
  };
}

export interface SubscriptionPatch {
  plan?: PlanId;
  status?: string;
  stripeCustomerId?: string | null;
  stripeSubscriptionId?: string | null;
  currentPeriodEnd?: string | null;
}

export async function findSubscription(userId: string): Promise<Row | undefined> {
  if (await usePostgres()) {
    const [r] = await pgDb().select().from(schema.subscriptions).where(eq(schema.subscriptions.userId, userId));
    return r ? mapSubscriptionRow(r as unknown as Row) : undefined;
  }
  const db = await readBillingJson();
  return db.subscriptions.find((s) => s.userId === userId);
}

export async function findSubscriptionByStripeId(stripeSubscriptionId: string): Promise<Row | undefined> {
  if (await usePostgres()) {
    const [r] = await pgDb().select().from(schema.subscriptions)
      .where(eq(schema.subscriptions.stripeSubscriptionId, stripeSubscriptionId));
    return r ? mapSubscriptionRow(r as unknown as Row) : undefined;
  }
  const db = await readBillingJson();
  return db.subscriptions.find((s) => s.stripeSubscriptionId === stripeSubscriptionId);
}

export async function upsertSubscription(userId: string, patch: SubscriptionPatch): Promise<Row> {
  if (await usePostgres()) {
    const db = pgDb();
    const values = {
      userId,
      plan: patch.plan ?? 'free',
      status: patch.status ?? 'active',
      stripeCustomerId: patch.stripeCustomerId ?? null,
      stripeSubscriptionId: patch.stripeSubscriptionId ?? null,
      currentPeriodEnd: patch.currentPeriodEnd ? new Date(patch.currentPeriodEnd) : null,
    };
    const [r] = await db.insert(schema.subscriptions).values({ ...values, id: randomUUID() })
      .onConflictDoUpdate({
        target: schema.subscriptions.userId,
        set: { ...values, updatedAt: new Date() },
      })
      .returning();
    return mapSubscriptionRow(r as unknown as Row);
  }
  return runBillingExclusive(async () => {
    const db = await readBillingJson();
    const now = new Date().toISOString();
    let sub = db.subscriptions.find((s) => s.userId === userId);
    if (!sub) {
      sub = {
        id: randomUUID(), userId, plan: patch.plan ?? 'free', status: patch.status ?? 'active',
        stripeCustomerId: patch.stripeCustomerId ?? null, stripeSubscriptionId: patch.stripeSubscriptionId ?? null,
        currentPeriodEnd: patch.currentPeriodEnd ?? null, createdAt: now, updatedAt: now,
      };
      db.subscriptions.push(sub);
    } else {
      if (patch.plan !== undefined) sub.plan = patch.plan;
      if (patch.status !== undefined) sub.status = patch.status;
      if (patch.stripeCustomerId !== undefined) sub.stripeCustomerId = patch.stripeCustomerId;
      if (patch.stripeSubscriptionId !== undefined) sub.stripeSubscriptionId = patch.stripeSubscriptionId;
      if (patch.currentPeriodEnd !== undefined) sub.currentPeriodEnd = patch.currentPeriodEnd;
      sub.updatedAt = now;
    }
    await writeBillingJson(db);
    return { ...sub };
  });
}

async function getCounter(userId: string, kind: string, period: string): Promise<number> {
  if (await usePostgres()) {
    const rows = await pgDb().select().from(schema.usageCounters)
      .where(eq(schema.usageCounters.userId, userId));
    const hit = rows.find((x) => x.kind === kind && x.period === period);
    return hit?.used ?? 0;
  }
  const db = await readBillingJson();
  return db.usageCounters.find((c) => c.userId === userId && c.kind === kind && c.period === period)?.used ?? 0;
}

/** Incrementa um contador de uso (ex.: minutos de áudio consumidos).
 * Sessões, documentos e agentes são contados ao vivo no Store e não
 * passam por aqui. */
export async function recordUsage(userId: string, kind: string, amount = 1, period = currentPeriod()): Promise<number> {
  if (await usePostgres()) {
    const db = pgDb();
    await db.insert(schema.usageCounters).values({ id: randomUUID(), userId, kind, period, used: amount })
      .onConflictDoUpdate({
        target: [schema.usageCounters.userId, schema.usageCounters.kind, schema.usageCounters.period],
        set: { used: sql`${schema.usageCounters.used} + ${amount}`, updatedAt: new Date() },
      });
    return getCounter(userId, kind, period);
  }
  return runBillingExclusive(async () => {
    const db = await readBillingJson();
    let c = db.usageCounters.find((x) => x.userId === userId && x.kind === kind && x.period === period);
    if (!c) {
      c = { id: randomUUID(), userId, kind, period, used: 0, updatedAt: new Date().toISOString() };
      db.usageCounters.push(c);
    }
    c.used += amount;
    c.updatedAt = new Date().toISOString();
    await writeBillingJson(db);
    return c.used;
  });
}

/** Apaga assinatura e contadores de um usuário (usado pelo DELETE /me). */
export async function deleteBillingData(userId: string): Promise<void> {
  if (await usePostgres()) {
    const db = pgDb();
    await db.delete(schema.usageCounters).where(eq(schema.usageCounters.userId, userId));
    await db.delete(schema.subscriptions).where(eq(schema.subscriptions.userId, userId));
    return;
  }
  await runBillingExclusive(async () => {
    const db = await readBillingJson();
    db.subscriptions = db.subscriptions.filter((s) => s.userId !== userId);
    db.usageCounters = db.usageCounters.filter((c) => c.userId !== userId);
    await writeBillingJson(db);
  });
}

// ---------------------------------------------------------------------------
// Store da plataforma (leitura ao vivo; JSON = instância nova por chamada,
// para não ler um snapshot desatualizado do arquivo)
// ---------------------------------------------------------------------------

let cachedPgStore: Store | undefined;
export async function getPlatformStore(): Promise<Store> {
  const s = await createStore();
  if (s.kind === 'postgres') {
    if (cachedPgStore) {
      await s.close();
      return cachedPgStore;
    }
    cachedPgStore = s;
    return s;
  }
  return s;
}

// ---------------------------------------------------------------------------
// Plano efetivo, uso e limites
// ---------------------------------------------------------------------------

/** O plano da assinatura só vale quando está pago/ativo; checkout criado
 * mas não pago ('pending'/'incomplete') e assinatura cancelada voltam ao free. */
export function effectivePlan(sub: Row | undefined): PlanId {
  if (!sub) return 'free';
  if (sub.status === 'active' || sub.status === 'trialing') {
    if (sub.plan === 'pro' || sub.plan === 'teams') return sub.plan;
  }
  return 'free';
}

export async function getEffectivePlan(userId: string): Promise<PlanId> {
  return effectivePlan(await findSubscription(userId));
}

/** Corpo da resposta 402 PLAN_LIMIT_EXCEEDED — o mesmo formato em todas
 * as rotas que aplicam limites (sessões, áudio, documentos), para o
 * cliente tratar o bloqueio de um só jeito. */
export function planLimitExceededBody(check: LimitCheck): Record<string, unknown> {
  return {
    error: 'PLAN_LIMIT_EXCEEDED',
    code: 'PLAN_LIMIT_EXCEEDED',
    plan: check.plan,
    kind: check.kind,
    limit: check.limit,
    used: check.used,
    message: `Limite do plano ${check.plan} excedido para ${check.kind} (${check.used}/${check.limit}). Faça upgrade para continuar.`,
  };
}

/** Áudio PCM16 mono 16 kHz: 32 000 bytes por segundo, 1 920 000 por minuto. */
export const AUDIO_BYTES_PER_MINUTE = 32_000 * 60;

/** Minutos de áudio medidos a partir dos bytes de fato recebidos
 * (PCM16/16 kHz mono). Minuto iniciado conta como minuto consumido;
 * 0 bytes = 0 minutos. Nada é inventado: só o áudio que chegou é contado. */
export function audioMinutesFromBytes(totalBytes: number): number {
  if (!Number.isFinite(totalBytes) || totalBytes <= 0) return 0;
  return Math.ceil(totalBytes / AUDIO_BYTES_PER_MINUTE);
}

/** Registra os minutos de áudio de uma sessão encerrada, medidos dos
 * bytes recebidos. Devolve os minutos registrados (0 quando não houve
 * áudio — nesse caso nada é escrito). É o produtor que faltava ao
 * contador audioMinutes: chamado no fechamento de /v1/stream e de
 * /v1/audio-stream. */
export async function recordAudioMinutes(userId: string, totalBytes: number): Promise<number> {
  const minutes = audioMinutesFromBytes(totalBytes);
  if (minutes <= 0) return 0;
  await recordUsage(userId, 'audioMinutes', minutes);
  return minutes;
}

export interface UsageSummary {
  period: string;
  plan: PlanId;
  limits: PlanLimits;
  used: Record<UsageKind, number>;
  remaining: Record<UsageKind, number>;
}

/** Resumo de uso do mês. `platformStore` (opcional) é o Store que a
 * plataforma já mantém aberto: passá-lo evita criar um JsonStore novo
 * que relê o arquivo do disco — a divergência entre as duas leituras
 * foi a hipótese da falha do teste de documentos no CI (ver AUDIT.md).
 * Sem ele, usa getPlatformStore() como antes. */
export async function getUsageSummary(userId: string, platformStore?: Store): Promise<UsageSummary> {
  const plan = await getEffectivePlan(userId);
  const limits = PLANS[plan].limits;
  const period = currentPeriod();
  const store = platformStore ?? (await getPlatformStore());
  const sessions = await store.listSessions(userId);
  const used: Record<UsageKind, number> = {
    sessions: sessions.filter((s) => typeof s.startedAt === 'string' && s.startedAt.startsWith(period)).length,
    audioMinutes: await getCounter(userId, 'audioMinutes', period),
    documents: (await store.listDocuments(userId)).length,
    agents: (await store.listProfiles(userId)).length,
  };
  const remaining: Record<UsageKind, number> = {
    sessions: Math.max(0, limits.sessionsPerMonth - used.sessions),
    audioMinutes: Math.max(0, limits.audioMinutesPerMonth - used.audioMinutes),
    documents: Math.max(0, limits.documents - used.documents),
    agents: Math.max(0, limits.agents - used.agents),
  };
  return { period, plan, limits, used, remaining };
}

export interface LimitCheck {
  allowed: boolean;
  plan: PlanId;
  kind: UsageKind;
  limit: number;
  used: number;
  remaining: number;
}

/** Enforcement de limites: devolve allowed=false quando o uso atual +
 * amount ultrapassa o limite do plano efetivo. `platformStore` (opcional)
 * é repassado a getUsageSummary (ver o comentário lá). */
export async function checkPlanLimit(
  userId: string,
  kind: UsageKind,
  amount = 1,
  platformStore?: Store,
): Promise<LimitCheck> {
  const summary = await getUsageSummary(userId, platformStore);
  const limit = summary.limits[LIMIT_KEY[kind]];
  const used = summary.used[kind];
  return {
    allowed: used + amount <= limit,
    plan: summary.plan,
    kind,
    limit,
    used,
    remaining: Math.max(0, limit - used),
  };
}

/** Assinatura para o export LGPD (GET /api/v1/export). */
export async function getSubscriptionForExport(userId: string): Promise<Row> {
  const sub = await findSubscription(userId);
  if (!sub) return { plan: 'free', status: 'active', stripeCustomerId: null, stripeSubscriptionId: null, currentPeriodEnd: null };
  return sub;
}

// ---------------------------------------------------------------------------
// Assinatura do webhook Stripe (HMAC SHA-256)
// ---------------------------------------------------------------------------

export interface SignatureCheck {
  valid: boolean;
  reason?: string;
}

/** Verifica o cabeçalho `Stripe-Signature` (`t=...,v1=...`) sobre o corpo
 * bruto. Comparação em tempo constante; rejeita timestamps fora da
 * tolerância (padrão 5 min, como o Stripe). Puro — testável sem HTTP. */
export function verifyStripeSignature(
  rawBody: string,
  header: string | undefined,
  secret: string,
  toleranceSec = 300,
): SignatureCheck {
  if (!header) return { valid: false, reason: 'missing signature header' };
  const parts = header.split(',').map((p) => p.trim());
  const tPart = parts.find((p) => p.startsWith('t='));
  const v1s = parts.filter((p) => p.startsWith('v1=')).map((p) => p.slice(3));
  if (!tPart || v1s.length === 0) return { valid: false, reason: 'malformed signature header' };
  const ts = Number(tPart.slice(2));
  if (!Number.isFinite(ts)) return { valid: false, reason: 'malformed timestamp' };
  if (Math.abs(Date.now() / 1000 - ts) > toleranceSec) return { valid: false, reason: 'timestamp outside tolerance' };
  const expected = createHmac('sha256', secret).update(`${tPart.slice(2)}.${rawBody}`).digest('hex');
  const expectedBuf = Buffer.from(expected, 'utf8');
  for (const v1 of v1s) {
    const givenBuf = Buffer.from(v1, 'utf8');
    if (givenBuf.length === expectedBuf.length && timingSafeEqual(givenBuf, expectedBuf)) {
      return { valid: true };
    }
  }
  return { valid: false, reason: 'signature mismatch' };
}

// ---------------------------------------------------------------------------
// Plugin Fastify
// ---------------------------------------------------------------------------

const checkoutBody = z.object({
  planId: z.enum(['free', 'pro', 'teams']),
  priceId: z.string().optional(),
});

const usageCheckBody = z.object({
  kind: z.enum(['sessions', 'audioMinutes', 'documents', 'agents']),
  amount: z.number().int().min(1).default(1),
  record: z.boolean().default(false),
});

export async function registerBilling(app: FastifyInstance): Promise<void> {
  // O webhook precisa do corpo BRUTO para verificar a assinatura HMAC.
  // Este hook preParsing (só para a rota do webhook) guarda o corpo cru
  // em req.rawBody e devolve um stream novo com os mesmos bytes, para o
  // parser JSON padrão continuar funcionando.
  app.addHook('preParsing', async (req, _reply, payload) => {
    if (req.method !== 'POST' || req.url.split('?')[0] !== '/api/v1/billing/webhook') return payload;
    const chunks: Buffer[] = [];
    for await (const chunk of payload) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string));
    }
    const raw = Buffer.concat(chunks).toString('utf8');
    (req as unknown as Record<string, unknown>).rawBody = raw;
    return Readable.from([raw]);
  });

  const actor = (req: { actor?: Row }): Row => req.actor as Row;

  app.get('/api/v1/billing/plans', async () => {
    const stripe = Boolean(process.env.STRIPE_SECRET_KEY);
    return {
      items: (Object.values(PLANS) as Plan[]).map((p) => ({
        id: p.id,
        name: p.name,
        priceMonthly: p.priceMonthly,
        currency: p.currency,
        priceId: priceIdForPlan(p.id) ?? null,
        limits: p.limits,
      })),
      mode: stripe ? 'stripe' : 'mock-prices',
    };
  });

  app.post('/api/v1/billing/checkout', async (req, reply) => {
    const b = checkoutBody.parse(req.body);
    const userId = actor(req as never).id;
    if (b.planId === 'free') {
      return { mode: 'mock', planId: 'free', checkoutUrl: null, message: 'O plano free não precisa de checkout.' };
    }
    const priceId = b.priceId ?? priceIdForPlan(b.planId);
    const secretKey = process.env.STRIPE_SECRET_KEY;
    if (!secretKey) {
      return {
        mode: 'mock', planId: b.planId, priceId: priceId ?? null, checkoutUrl: null,
        message: 'Configure STRIPE_SECRET_KEY e STRIPE_PRICE_PRO/STRIPE_PRICE_TEAMS para checkout real.',
      };
    }
    if (!priceId) return reply.code(400).send({ error: 'PRICE_ID_REQUIRED', planId: b.planId });
    const publicUrl = process.env.PUBLIC_URL || 'http://localhost:5173';
    const body = new URLSearchParams({
      mode: 'subscription',
      'line_items[0][price]': priceId,
      'line_items[0][quantity]': '1',
      'metadata[user_id]': userId,
      'metadata[plan_id]': b.planId,
      client_reference_id: userId,
      success_url: `${publicUrl}?checkout=success`,
      cancel_url: `${publicUrl}?checkout=cancelled`,
    });
    // A chave secreta vai só no cabeçalho Authorization desta chamada;
    // nunca entra em logs nem na resposta.
    const r = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${secretKey}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    if (!r.ok) {
      return reply.code(502).send({ error: 'STRIPE_ERROR', details: (await r.text()).slice(0, 300) });
    }
    const s = (await r.json()) as { url?: string; customer?: string };
    await upsertSubscription(userId, {
      plan: b.planId, status: 'pending',
      stripeCustomerId: typeof s.customer === 'string' ? s.customer : null,
    });
    return { mode: 'stripe', planId: b.planId, priceId, checkoutUrl: s.url ?? null };
  });

  app.post('/api/v1/billing/webhook', async (req, reply) => {
    const secret = process.env.STRIPE_WEBHOOK_SECRET;
    const rawBody = ((req as unknown as Record<string, unknown>).rawBody as string | undefined) ?? '';
    // Sem segredo configurado: 503 em produção; aceita só com mock
    // explícito (BILLING_MOCK_WEBHOOK=true), nunca por omissão.
    if (!secret) {
      if (process.env.BILLING_MOCK_WEBHOOK !== 'true') {
        return reply.code(503).send({ error: 'WEBHOOK_NOT_CONFIGURED' });
      }
    } else {
      const check = verifyStripeSignature(rawBody, req.headers['stripe-signature'] as string | undefined, secret);
      if (!check.valid) return reply.code(400).send({ error: 'INVALID_SIGNATURE', reason: check.reason });
    }
    const event = req.body as { type?: string; data?: { object?: Record<string, unknown> } };
    const type = event?.type ?? 'unknown';
    const obj = (event?.data?.object ?? {}) as Record<string, any>;
    const mode = secret ? 'stripe' : 'mock';

    const userIdFromEvent = (): string | undefined => {
      const meta = obj.metadata as Record<string, string> | undefined;
      return meta?.user_id || (typeof obj.client_reference_id === 'string' ? obj.client_reference_id : undefined);
    };

    if (type === 'checkout.session.completed') {
      const userId = userIdFromEvent();
      if (!userId) return reply.code(400).send({ error: 'WEBHOOK_MISSING_USER' });
      const meta = obj.metadata as Record<string, string> | undefined;
      const plan = (meta?.plan_id === 'pro' || meta?.plan_id === 'teams' ? meta.plan_id : undefined)
        ?? planForPriceId(typeof obj.price === 'string' ? obj.price : undefined)
        ?? 'pro';
      await upsertSubscription(userId, {
        plan, status: 'active',
        stripeCustomerId: typeof obj.customer === 'string' ? obj.customer : null,
        stripeSubscriptionId: typeof obj.subscription === 'string' ? obj.subscription : null,
      });
      return { received: true, type, mode, plan };
    }
    if (type === 'customer.subscription.updated' || type === 'customer.subscription.deleted') {
      const stripeId = typeof obj.id === 'string' ? obj.id : undefined;
      const existing = stripeId ? await findSubscriptionByStripeId(stripeId) : undefined;
      if (!existing) return { received: true, type, mode, ignored: 'unknown subscription' };
      const patch: SubscriptionPatch = {
        status: type === 'customer.subscription.deleted' ? 'canceled' : String(obj.status ?? existing.status),
      };
      const priceId = obj?.items?.data?.[0]?.price?.id as string | undefined;
      const mapped = planForPriceId(priceId);
      if (mapped) patch.plan = mapped;
      if (typeof obj.current_period_end === 'number') {
        patch.currentPeriodEnd = new Date(obj.current_period_end * 1000).toISOString();
      }
      await upsertSubscription(existing.userId, patch);
      return { received: true, type, mode, status: patch.status };
    }
    if (type === 'invoice.payment_failed') {
      const stripeId = typeof obj.subscription === 'string' ? obj.subscription : undefined;
      const existing = stripeId ? await findSubscriptionByStripeId(stripeId) : undefined;
      if (existing) await upsertSubscription(existing.userId, { status: 'past_due' });
      return { received: true, type, mode };
    }
    return { received: true, type, mode, ignored: true };
  });

  app.get('/api/v1/billing/subscription', async (req) => {
    const userId = actor(req as never).id;
    const sub = await findSubscription(userId);
    const plan = effectivePlan(sub);
    const usage = await getUsageSummary(userId);
    return {
      plan,
      status: sub?.status ?? 'active',
      stripeSubscriptionId: sub?.stripeSubscriptionId ?? null,
      currentPeriodEnd: sub?.currentPeriodEnd ?? null,
      limits: PLANS[plan].limits,
      usage,
      mode: process.env.STRIPE_SECRET_KEY ? 'stripe' : 'mock',
    };
  });

  app.get('/api/v1/billing/usage', async (req) => {
    return getUsageSummary(actor(req as never).id);
  });

  // Enforcement de limites por plano. Quem consome sessões/minutos/
  // documentos (hoje: o cliente, futuramente POST /sessions e o proxy de
  // áudio) chama este endpoint antes de consumir: 402 PLAN_LIMIT_EXCEEDED
  // quando o plano estourou, 200 com allowed=true caso contrário.
  // Com record=true e kind=audioMinutes, o uso é registrado após a
  // liberação (sessões/documentos/agentes são contados ao vivo no Store).
  app.post('/api/v1/billing/usage/check', async (req, reply) => {
    const b = usageCheckBody.parse(req.body);
    const userId = actor(req as never).id;
    const check = await checkPlanLimit(userId, b.kind, b.amount);
    if (!check.allowed) {
      return reply.code(402).send(planLimitExceededBody(check));
    }
    if (b.record && b.kind === 'audioMinutes') {
      const used = await recordUsage(userId, b.kind, b.amount);
      return { allowed: true, plan: check.plan, kind: check.kind, limit: check.limit, used, remaining: Math.max(0, check.limit - used) };
    }
    return { allowed: true, plan: check.plan, kind: check.kind, limit: check.limit, used: check.used, remaining: check.remaining };
  });
}
