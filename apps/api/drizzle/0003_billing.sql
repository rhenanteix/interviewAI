-- Fase 4 — cobrança: assinaturas e contadores de uso.
-- Aplicada por `npm run db:migrate` (apps/api/src/db/migrate.ts).
-- Idempotente: pode rodar mais de uma vez.
-- subscriptions: uma por usuário (UNIQUE user_id); o plano só vale para
-- limites quando status = 'active' (ou 'trialing'); 'pending'/'incomplete'
-- (checkout criado, não pago) continua com os limites do plano free.
-- usage_counters: uso acumulado por tipo (ex.: 'audioMinutes') e período
-- mensal 'YYYY-MM'. Sessões, documentos e agentes são contados ao vivo a
-- partir das tabelas sessions/documents/profiles, não daqui.
CREATE TABLE IF NOT EXISTS subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan text NOT NULL DEFAULT 'free',
  status text NOT NULL DEFAULT 'active',
  stripe_customer_id text,
  stripe_subscription_id text,
  current_period_end timestamp,
  created_at timestamp DEFAULT now(),
  updated_at timestamp DEFAULT now(),
  UNIQUE (user_id)
);
CREATE INDEX IF NOT EXISTS subscriptions_user_id_idx ON subscriptions(user_id);
CREATE INDEX IF NOT EXISTS subscriptions_stripe_subscription_id_idx ON subscriptions(stripe_subscription_id);

CREATE TABLE IF NOT EXISTS usage_counters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL,
  period text NOT NULL,
  used integer NOT NULL DEFAULT 0,
  updated_at timestamp DEFAULT now(),
  UNIQUE (user_id, kind, period)
);
CREATE INDEX IF NOT EXISTS usage_counters_user_id_idx ON usage_counters(user_id);
