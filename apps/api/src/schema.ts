import { pgTable, uuid, text, timestamp, boolean, integer, real, jsonb, uniqueIndex, index } from 'drizzle-orm/pg-core';
import { vector } from 'drizzle-orm/pg-core';

// Fase 1 — schema completo (Drizzle + pgvector). As tabelas espelham o
// formato JSON usado até aqui (platform.ts / JsonStore), para que a troca
// de persistência não mude as respostas da API REST.
// Embeddings ficam NULL sem chaves de provedor (Fase 3 — RAG).

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  name: text('name'),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const refreshTokens = pgTable('refresh_tokens', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: timestamp('expires_at').notNull(),
  revokedAt: timestamp('revoked_at'),
  userAgent: text('user_agent'),
  ip: text('ip'),
  createdAt: timestamp('created_at').defaultNow(),
}, (t) => [index('refresh_tokens_user_id_idx').on(t.userId)]);

export const workspaces = pgTable('workspaces', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  ownerId: uuid('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at').defaultNow(),
});

export const memberships = pgTable('memberships', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  role: text('role').notNull().default('member'),
}, (t) => [uniqueIndex('memberships_user_workspace_unique').on(t.userId, t.workspaceId)]);

export const profiles = pgTable('profiles', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  workspaceId: uuid('workspace_id').references(() => workspaces.id, { onDelete: 'set null' }),
  name: text('name').notNull(),
  context: text('context').default(''),
  targetLang: text('target_lang').default('pt-BR'),
  tone: text('tone').default('neutral'),
  createdAt: timestamp('created_at').defaultNow(),
}, (t) => [index('profiles_user_id_idx').on(t.userId)]);

export const documents = pgTable('documents', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  workspaceId: uuid('workspace_id').references(() => workspaces.id, { onDelete: 'set null' }),
  name: text('name').notNull(),
  size: integer('size').notNull().default(0),
  chunks: integer('chunks').notNull().default(0),
  text: text('text').notNull().default(''),
  embedding: vector('embedding', { dimensions: 1536 }),
  createdAt: timestamp('created_at').defaultNow(),
}, (t) => [index('documents_user_id_idx').on(t.userId)]);

export const documentChunks = pgTable('document_chunks', {
  id: uuid('id').primaryKey().defaultRandom(),
  documentId: uuid('document_id').notNull().references(() => documents.id, { onDelete: 'cascade' }),
  chunkIndex: integer('chunk_index').notNull().default(0),
  chunk: text('chunk').notNull(),
  embedding: vector('embedding', { dimensions: 1536 }),
}, (t) => [index('document_chunks_document_id_idx').on(t.documentId)]);

export const sessions = pgTable('sessions', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  profileId: uuid('profile_id').references(() => profiles.id, { onDelete: 'set null' }),
  workspaceId: uuid('workspace_id').references(() => workspaces.id, { onDelete: 'set null' }),
  mode: text('mode').notNull().default('assist'),
  consent: boolean('consent').notNull().default(false),
  storeTranscript: boolean('store_transcript').notNull().default(false),
  startedAt: timestamp('started_at').defaultNow(),
  endedAt: timestamp('ended_at'),
  // Campos extras enviados pelo cliente na criação da sessão (o JSON
  // antigo aceitava qualquer campo). Preservados sem mudar a API.
  meta: jsonb('meta').notNull().default({}),
}, (t) => [index('sessions_user_id_idx').on(t.userId)]);

export const turns = pgTable('turns', {
  id: uuid('id').primaryKey().defaultRandom(),
  sessionId: uuid('session_id').notNull().references(() => sessions.id, { onDelete: 'cascade' }),
  original: text('original'),
  translation: text('translation'),
  answer: text('answer'),
  latencyMs: integer('latency_ms'),
  // Fase 2 — diarização: quem falou (índice do speaker do Deepgram) e a
  // confiança da atribuição (0..1). Nullable: turnos antigos e turnos sem
  // STT com diarização não têm esses valores.
  speaker: integer('speaker'),
  confidence: real('confidence'),
  createdAt: timestamp('created_at').defaultNow(),
}, (t) => [index('turns_session_id_idx').on(t.sessionId)]);

export const integrations = pgTable('integrations', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  provider: text('provider').notNull(),
  enabled: boolean('enabled').notNull().default(false),
  status: text('status').notNull().default('mock-needs-oauth'),
  createdAt: timestamp('created_at').defaultNow(),
}, (t) => [index('integrations_user_id_idx').on(t.userId)]);

export const webhooks = pgTable('webhooks', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  url: text('url').notNull(),
  event: text('event').notNull(),
  status: text('status').notNull().default('mock-not-delivering'),
  createdAt: timestamp('created_at').defaultNow(),
}, (t) => [index('webhooks_user_id_idx').on(t.userId)]);

export const auditEvents = pgTable('audit_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  event: text('event').notNull(),
  createdAt: timestamp('created_at').defaultNow(),
}, (t) => [index('audit_events_user_id_idx').on(t.userId)]);

// Fase 4 — cobrança (Stripe) e LGPD. Uma assinatura por usuário
// (UNIQUE user_id); contadores de uso por tipo e período (YYYY-MM);
// registros de consentimento com revogação (LGPD, art. 8º, § 5º).
export const subscriptions = pgTable('subscriptions', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  plan: text('plan').notNull().default('free'),
  status: text('status').notNull().default('active'),
  stripeCustomerId: text('stripe_customer_id'),
  stripeSubscriptionId: text('stripe_subscription_id'),
  currentPeriodEnd: timestamp('current_period_end'),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
}, (t) => [
  uniqueIndex('subscriptions_user_id_unique').on(t.userId),
  index('subscriptions_user_id_idx').on(t.userId),
  index('subscriptions_stripe_subscription_id_idx').on(t.stripeSubscriptionId),
]);

export const usageCounters = pgTable('usage_counters', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(),
  period: text('period').notNull(),
  used: integer('used').notNull().default(0),
  updatedAt: timestamp('updated_at').defaultNow(),
}, (t) => [
  uniqueIndex('usage_counters_user_kind_period_unique').on(t.userId, t.kind, t.period),
  index('usage_counters_user_id_idx').on(t.userId),
]);

export const consentRecords = pgTable('consent_records', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  scope: text('scope').notNull().default('audio_capture'),
  granted: boolean('granted').notNull().default(true),
  policyVersion: text('policy_version').notNull().default('1.0'),
  grantedAt: timestamp('granted_at').defaultNow(),
  revokedAt: timestamp('revoked_at'),
  createdAt: timestamp('created_at').defaultNow(),
}, (t) => [index('consent_records_user_id_idx').on(t.userId)]);
