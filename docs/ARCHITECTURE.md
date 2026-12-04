# Architecture v0.4 (Fase 1 aplicada)

Browser React → Fastify REST /api/v1 and WebSocket /v1/realtime → Anthropic (optional).

Persistência: `Store` em `apps/api/src/store.ts` — `DbStore` (PostgreSQL via
Drizzle + pgvector, schema em `apps/api/src/schema.ts`, migrations em
`apps/api/drizzle/`) quando `DATABASE_URL` existe e responde; senão
`JsonStore` (arquivo JSON local). O modo demo continua funcionando sem banco
e sem chaves. `/health` e `/ready` reportam `storage: 'json' | 'postgres'`.

Auth: access JWT 15 min + refresh JWT 7 dias com rotação e revogação
(`refresh_tokens`, hash SHA-256). Refresh em cookie HttpOnly
(`/api/v1/auth`); o campo `refreshToken` no corpo é legado, mantido para o
web atual. `POST /v1/session` exige Bearer: a sessão de streaming pertence
ao usuário autenticado.

Pipeline demo (sem chaves): dicionário pt/en/es em
`packages/providers/src/demo-dictionary.ts`, usado por
`FakeTranslationProvider` e `MockLlm`; a resposta é fundamentada no
contexto/documentos e diz explicitamente quando o contexto não cobre a
pergunta, sem inventar experiência.

Ainda não implementado: Deepgram audio streaming, speaker diarization,
enterprise SSO, Stripe real, LGPD completa e produção. A extensão e o app
Electron são scaffolds.

See API documentation at http://localhost:3001/docs.
