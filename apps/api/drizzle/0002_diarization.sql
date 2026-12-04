-- Fase 2 — diarização: speaker e confidence nos turnos.
-- Aplicada por `npm run db:migrate` (apps/api/src/db/migrate.ts).
-- Idempotente: pode rodar mais de uma vez.
-- speaker: índice do falante atribuído pelo STT (Deepgram diarize=true).
-- confidence: confiança da atribuição do falante (0..1).
-- Nullable: turnos antigos e turnos sem STT com diarização ficam NULL.
ALTER TABLE turns ADD COLUMN IF NOT EXISTS speaker integer;
ALTER TABLE turns ADD COLUMN IF NOT EXISTS confidence real;
