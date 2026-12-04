-- Fase 4 — LGPD: registros de consentimento (art. 8º, § 5º — o
-- consentimento pode ser revogado a qualquer momento, e a revogação fica
-- registrada em vez de apagar o histórico).
-- Aplicada por `npm run db:migrate` (apps/api/src/db/migrate.ts).
-- Idempotente: pode rodar mais de uma vez.
-- scope: o que foi consentido (ex.: 'audio_capture' — captura de áudio
-- do microfone/aba para transcrição ao vivo).
-- policy_version: versão da política de privacidade vigente no aceite
-- (ver docs/PRIVACY.md).
-- granted_at: quando o consentimento foi dado; revoked_at: quando foi
-- revogado (NULL = consentimento ativo).
CREATE TABLE IF NOT EXISTS consent_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope text NOT NULL DEFAULT 'audio_capture',
  granted boolean NOT NULL DEFAULT true,
  policy_version text NOT NULL DEFAULT '1.0',
  granted_at timestamp DEFAULT now(),
  revoked_at timestamp,
  created_at timestamp DEFAULT now()
);
CREATE INDEX IF NOT EXISTS consent_records_user_id_idx ON consent_records(user_id);
