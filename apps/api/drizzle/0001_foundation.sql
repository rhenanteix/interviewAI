-- Fase 1 — fundação: tabelas + pgvector. Aplicada por `npm run db:migrate`
-- (apps/api/src/db/migrate.ts) ou por `drizzle-kit migrate`.
-- Idempotente: pode rodar mais de uma vez.
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  name text,
  created_at timestamp DEFAULT now(),
  updated_at timestamp DEFAULT now()
);

CREATE TABLE IF NOT EXISTS refresh_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamp NOT NULL,
  revoked_at timestamp,
  user_agent text,
  ip text,
  created_at timestamp DEFAULT now()
);
CREATE INDEX IF NOT EXISTS refresh_tokens_user_id_idx ON refresh_tokens(user_id);

CREATE TABLE IF NOT EXISTS workspaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamp DEFAULT now()
);

CREATE TABLE IF NOT EXISTS memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'member',
  UNIQUE (user_id, workspace_id)
);

CREATE TABLE IF NOT EXISTS profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace_id uuid REFERENCES workspaces(id) ON DELETE SET NULL,
  name text NOT NULL,
  context text DEFAULT '',
  target_lang text DEFAULT 'pt-BR',
  tone text DEFAULT 'neutral',
  created_at timestamp DEFAULT now()
);
CREATE INDEX IF NOT EXISTS profiles_user_id_idx ON profiles(user_id);

CREATE TABLE IF NOT EXISTS documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace_id uuid REFERENCES workspaces(id) ON DELETE SET NULL,
  name text NOT NULL,
  size integer NOT NULL DEFAULT 0,
  chunks integer NOT NULL DEFAULT 0,
  text text NOT NULL DEFAULT '',
  embedding vector(1536),
  created_at timestamp DEFAULT now()
);
CREATE INDEX IF NOT EXISTS documents_user_id_idx ON documents(user_id);

CREATE TABLE IF NOT EXISTS document_chunks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  chunk_index integer NOT NULL DEFAULT 0,
  chunk text NOT NULL,
  embedding vector(1536)
);
CREATE INDEX IF NOT EXISTS document_chunks_document_id_idx ON document_chunks(document_id);

CREATE TABLE IF NOT EXISTS sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  profile_id uuid REFERENCES profiles(id) ON DELETE SET NULL,
  workspace_id uuid REFERENCES workspaces(id) ON DELETE SET NULL,
  mode text NOT NULL DEFAULT 'assist',
  consent boolean NOT NULL DEFAULT false,
  store_transcript boolean NOT NULL DEFAULT false,
  started_at timestamp DEFAULT now(),
  ended_at timestamp,
  meta jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS sessions_user_id_idx ON sessions(user_id);

CREATE TABLE IF NOT EXISTS turns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  original text,
  translation text,
  answer text,
  latency_ms integer,
  created_at timestamp DEFAULT now()
);
CREATE INDEX IF NOT EXISTS turns_session_id_idx ON turns(session_id);

CREATE TABLE IF NOT EXISTS integrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider text NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'mock-needs-oauth',
  created_at timestamp DEFAULT now()
);
CREATE INDEX IF NOT EXISTS integrations_user_id_idx ON integrations(user_id);

CREATE TABLE IF NOT EXISTS webhooks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  url text NOT NULL,
  event text NOT NULL,
  status text NOT NULL DEFAULT 'mock-not-delivering',
  created_at timestamp DEFAULT now()
);
CREATE INDEX IF NOT EXISTS webhooks_user_id_idx ON webhooks(user_id);

CREATE TABLE IF NOT EXISTS audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event text NOT NULL,
  created_at timestamp DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_events_user_id_idx ON audit_events(user_id);
