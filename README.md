# InterviewIA — Copilot de Entrevista ao Vivo

Copiloto multilíngue em tempo real para entrevistas: transcrição (STT), tradução e
assistência contextual com sugestões de resposta. Stack: TypeScript, React/Vite,
Fastify, WebSocket, Zod, Drizzle, PostgreSQL/pgvector, Redis.

> **Status:** desenvolvimento inicial (`0.1.x`). Não é um SaaS de produção.
> Fase 1 concluída: PostgreSQL/pgvector ligado (com fallback para JSON),
> refresh token com rotação em cookie HttpOnly e pipeline demo melhorado.
> Funcionalidades de áudio real e cobrança estão em construção.
> Consulte a tabela de status abaixo.

---

## O que é

O InterviewIA captura áudio do microfone (ou aba/sistema), transmite para um
provedor de STT (Deepgram ou Whisper local), traduz e gera sugestões de resposta
contextualizadas (Anthropic ou modo demo simulado). Tudo roda localmente ou em
containers Docker, sem enviar dados para terceiros sem o seu consentimento.

### Principais funcionalidades

- Transcrição de áudio em tempo real via WebSocket (Deepgram STT ou Whisper local).
- Tradução entre português, inglês e espanhol (modo demo ou Anthropic).
- Modo assistência: sugestões de resposta para perguntas de entrevista.
- **Chrome Extension (MV3)**: captura de áudio da aba via side panel, indicador visual
  de captura, consentimento obrigatório no primeiro uso e botão de apagar dados locais.
- Persistência local de sessões, perfis e histórico (opcional, desativada por padrão).
- API REST com Swagger (`/docs`) e WebSocket para áudio em tempo real.
- Docker Compose com PostgreSQL/pgvector e Redis.
- **Nada é persistido por padrão**: áudio e transcrições não são gravados em disco.

---

## Demo

![Demo do InterviewIA](docs/demo.gif)

> Coloque um GIF real da aplicação em execução em `docs/demo.gif` e atualize o link acima.
> Sugestão: grave uma sessão curta (consentimento → captura de aba → transcrição →
> tradução → sugestão de resposta) com aproximadamente 800x450 px.

---

## Quickstart (3 comandos)

```bash
npm install
cp .env.example .env
npm run dev
```

Abra:
- Landing pública: http://localhost:5173
- Console de streaming: http://localhost:5173/app/
- API: http://localhost:3001
- Swagger: http://localhost:3001/docs

Configure `JWT_SECRET` (32+ caracteres) no `.env` antes de iniciar a API.

### Com ou sem banco (Fase 1)

Sem `DATABASE_URL`, a API usa o JSON local (`DATA_FILE`) — modo demo, sem
banco e sem chaves. Com Postgres, os mesmos dados vão para o banco:

```bash
docker compose up -d postgres redis
DATABASE_URL=postgres://copilot:copilot@localhost:5432/copilot npm run db:migrate -w @interviewia/api
DATABASE_URL=postgres://copilot:copilot@localhost:5432/copilot npm run dev
```

`/health` e `/ready` reportam `storage: 'json' | 'postgres'`. Se o Postgres
estiver configurado mas indisponível, a API volta para o JSON e registra um
aviso no log — o demo nunca quebra.

### Autenticação (Fase 1)

Login e registro devolvem `accessToken` (15 min) e `refreshToken` (7 dias).
O refresh também vai em cookie `HttpOnly` (`/api/v1/auth`), com rotação a
cada uso: reutilizar um refresh já usado retorna 401. `POST /api/v1/auth/logout`
revoga o refresh atual e `DELETE /api/v1/me` revoga todos e apaga a conta.
A sessão de streaming (`POST /v1/session`) exige Bearer do usuário — o áudio
fica vinculado à conta, não a um id aleatório.

### Provedores e RAG (Fase 2)

Onde cada chave entra (`.env`, ver `.env.example`, seção 2):

| Provedor | Variável | O que habilita |
|----------|----------|----------------|
| Deepgram (STT) | `DEEPGRAM_API_KEY` | Transcrição real via proxy WebSocket (`/v1/audio-stream`), com diarização (`DEEPGRAM_DIARIZE=true`, modelo `DEEPGRAM_MODEL=nova-3`) |
| Whisper local | `WHISPER_URL` | STT local via container whisper.cpp (`http://localhost:8080/inference`) |
| Anthropic (LLM) | `ANTHROPIC_API_KEY` | Tradução e sugestão de resposta reais (modelo `ANTHROPIC_MODEL`) |
| Embeddings | `EMBEDDINGS_API_URL` (+ `EMBEDDINGS_API_KEY` opcional, `EMBEDDINGS_MODEL=text-embedding-3-small`) | Upload de documentos gera embeddings reais (1536 dims) e os persiste em `document_chunks.embedding`; sem a URL, continua o noop, sem rede (Fase 4) |

**O que funciona sem chave:** modo demo completo — STT fake, tradução demo
(dicionário pt/en/es), sugestão de resposta demo no `/v1/stream` (evento
`answer`, exibida também na extensão) e RAG por keyword sobre os documentos
(`POST /api/v1/retrieve`, `mode: 'keyword'`) e diarização mock (turnos sem
`speaker`/`confidence`).

**O que só funciona com chave:** STT real (Deepgram ou Whisper local),
tradução real (Anthropic), diarização real (Deepgram atribui `speaker` e
`confidence` a cada turno, persistidos em `turns.speaker`/`turns.confidence`)
e embeddings reais no upload (`EMBEDDINGS_API_URL` + `EMBEDDINGS_API_KEY` se
o endpoint exigir; `EMBEDDINGS_MODEL` padrão `text-embedding-3-small`).
Com embeddings configurados, o upload responde
`mode: 'vector-retrieval'` e `embeddings: <nº de vetores salvos>`; sem eles,
`mode: 'local-keyword-retrieval'` e `embeddings: 0`. O retrieve vetorial
(`mode: 'vector'`) depende de embutir a consulta — ainda não ligado no
endpoint `/retrieve`, que segue em keyword mesmo com vetores salvos (ver
`docs/DEV-PLAN.md`, Fase 4).

`GET /api/v1/capabilities` reporta o estado atual: `stt`, `diarization`
(`deepgram-when-configured` ou `mock`) e `rag`
(`keyword-now-vector-when-embeddings`).

### Cobrança e LGPD (Fase 4)

Planos com limites (`GET /api/v1/billing/plans`): **free** (5 sessões/mês,
30 min de áudio/mês, 3 documentos, 1 agente), **pro** (100 / 600 / 50 / 5,
R$ 49/mês) e **teams** (1000 / 5000 / 500 / 25, R$ 149/mês). Sem
`STRIPE_SECRET_KEY`, `POST /api/v1/billing/checkout` responde em modo mock
e nenhuma cobrança real acontece; com a chave e os price IDs
(`STRIPE_PRICE_PRO`, `STRIPE_PRICE_TEAMS`), cria uma Checkout Session
real no Stripe. O webhook (`POST /api/v1/billing/webhook`) verifica a
assinatura HMAC SHA-256 com `STRIPE_WEBHOOK_SECRET` e ativa/cancela a
assinatura conforme os eventos; sem o segredo, rejeita com 503 em produção
e só aceita com `BILLING_MOCK_WEBHOOK=true` explícito. `GET
/api/v1/billing/subscription` mostra o plano atual e `GET
/api/v1/billing/usage` o uso do mês; `POST /api/v1/billing/usage/check`
retorna 402 `PLAN_LIMIT_EXCEEDED` quando o plano estoura.

Consentimento de áudio (LGPD, art. 8º): `POST /api/v1/consent/audio`
registra aceite com timestamp, escopo e versão da política; `GET
/api/v1/consent` lista e `POST /api/v1/consent/:id/revoke` revoga.
`GET /api/v1/export` devolve usuário, perfis, documentos (texto + chunks),
sessões (com turnos), consentimentos, assinatura e uso; `DELETE /api/v1/me`
apaga tudo, incluindo chunks, tokens, consentimentos e assinatura.
Retenção e direitos do titular em `docs/PRIVACY.md`.

### Carregar a extensão Chrome (MV3)

1. `npm run build --workspace @interviewia/extension` (gera `apps/extension/dist`)
2. Acesse `chrome://extensions/` no Chrome/Edge
3. Ative "Modo do desenvolvedor"
4. Clique "Carregar sem compactação" e selecione `apps/extension/dist`
5. Abra o painel lateral da extensão ao lado de uma aba com áudio/vídeo

---

## Tabela de status

| Componente | Status | Observação |
|------------|--------|------------|
| API Fastify + WebSocket | ✅ | Funcional (modo demo sem chaves) |
| Transcrição STT (Deepgram) | ⚠️ | Requer `DEEPGRAM_API_KEY` |
| Transcrição STT (Whisper local) | ⚠️ | Requer container whisper.cpp, `WHISPER_URL` |
| Tradução/LLM (Anthropic) | ⚠️ | Requer `ANTHROPIC_API_KEY` |
| RAG (keyword) | ✅ | Chunks persistidos no upload (`document_chunks`); funcional sem chaves (`POST /api/v1/retrieve`, `mode: 'keyword'`) |
| RAG vetorial (pgvector) | ⚠️ | Upload gera embeddings com `EMBEDDINGS_API_URL` configurado (Fase 4); `/retrieve` embute a consulta com `embedQuery()` e responde em `mode: 'vector'` quando há vetores — sem provider, cai para keyword |
| Sugestão de resposta na extensão | ✅ | Evento `answer` do `/v1/stream` exibido no painel lateral, com falante/latência e botão de copiar; sobrevive a reconexões (Fase 4) |
| Histórico de sessões | ✅ | Listar, buscar (`?q=&profileId=&from=&to=`), detalhe, encerrar e exportar JSON/TXT; console web e extensão em modo demo |
| Diarização (speaker por turno) | ⚠️ | Real com `DEEPGRAM_API_KEY` (`DEEPGRAM_DIARIZE=true`); sem chave, mock |
| Autenticação JWT | ✅ | Access 15 min + refresh com rotação em cookie HttpOnly; revogação em logout e `DELETE /me` |
| Refresh token (rotação/revogação) | ✅ | Hash SHA-256 em `refresh_tokens`; reuso após rotação retorna 401 |
| Persistência PostgreSQL | ✅ | Drizzle + pgvector (`apps/api/drizzle/0001_foundation.sql`); fallback automático para JSON sem `DATABASE_URL` |
| Pipeline demo (sem chaves) | ✅ | Dicionário pt/en/es de frases de entrevista; resposta fundamentada no contexto, sem inventar experiência |
| Microfone virtual | ❌ | Não implementado |
| Apps desktop/extensão | ⚠️ | Extensão MV3 funcional (side panel); desktop em scaffold |
| Cobrança (Stripe) | ⚠️ | Planos free/pro/teams com limites; checkout mock sem `STRIPE_SECRET_KEY`, real com chave + price IDs; webhook com verificação HMAC (Fase 4) |
| Consentimento de áudio (primeiro uso) | ✅ | Obrigatório, salvo em `chrome.storage.local`; aceite registrado na API (`POST /api/v1/consent/audio`, revogável) |
| Exportação e exclusão (LGPD) | ✅ | `GET /api/v1/export` (perfis, documentos, sessões, consentimentos, assinatura) e `DELETE /api/v1/me` apaga tudo; ver `docs/PRIVACY.md` |
| Indicador "capturando áudio da aba" | ✅ | Visível no painel lateral durante a captura |
| Apagar dados locais | ✅ | Botão no painel lateral; limpa storage + localStorage |
| Persistência de áudio/transcrição | ❌ | Nada é persistido por padrão |

---

## Arquitetura

```
Browser (React/Vite)
   │ HTTP / WebSocket
   ▼
Fastify API (localhost:3001)
   ├─ /api/v1/*  →  REST (auth, perfis, documentos, sessões)
   ├─ /v1/realtime →  WebSocket (texto, modo assist/translate)
   ├─ /v1/audio-stream →  WebSocket (PCM16 → Deepgram STT)
   └─ /docs      →  Swagger UI
   │
   ├─ Anthropic (LLM: tradução + resposta)
   ├─ Deepgram (STT: streaming de áudio)
   ├─ Whisper local (STT: via whisper.cpp container)
   ├─ PostgreSQL/pgvector (via Docker Compose)
   └─ Redis (cache/filas)
```

Extensão Chrome MV3:
```
Side panel (React/Vite-like TS)
   │ chrome.runtime.sendMessage
   ▼
Service worker (background)
   ├─ tabCapture.getMediaStreamId
   ├─ offscreen.createDocument (AUDIO_PLAYBACK)
   └─ AudioWorklet + PCM16 16 kHz mono → API WebSocket
```

Detalhes em `docs/ARCHITECTURE.md` e `docs/PLAN.md`.

---

## FAQ de privacidade

**Meus áudios e transcrições são enviados para terceiros?**

Apenas se você configurar chaves de provedor (Deepgram, Anthropic). Sem chaves,
o sistema roda em modo demo local, sem envio externo. Nunca envie dados de
terceiros sem consentimento explícito.

**Onde os dados são armazenados?**

Sem `DATABASE_URL`, em arquivo JSON local (`DATA_FILE`). Com `DATABASE_URL`,
em PostgreSQL (tabelas em `apps/api/src/schema.ts`, migrations em
`apps/api/drizzle/`). Refresh tokens ficam por hash SHA-256 e o cookie de
refresh é `HttpOnly`.

**O áudio do microfone/aba sai do meu computador?**

Somente quando você inicia uma sessão de streaming e há uma chave Deepgram ou
Whisper local configurada. Caso contrário, nada é enviado para a rede.

**O áudio e as transcrições são persistidos?**

Não por padrão. A extensão não grava áudio nem transcrições em disco. O botão
"Apagar dados locais" limpa qualquer configuração armazenada em
`chrome.storage.local` e `localStorage`.

**Posso excluir meus dados?**

Sim. Use `DELETE /api/v1/me` para remover conta e registros associados —
incluindo chunks de documentos, tokens, consentimentos e assinatura — ou
exporte via `GET /api/v1/export`. Na extensão, use "Apagar dados locais".
Detalhes de retenção e direitos em `docs/PRIVACY.md`.

**Este projeto está em conformidade com LGPD/GDPR?**

Parcialmente (Fase 4): consentimento de áudio registrado com timestamp,
escopo e versão da política, revogação, exportação completa e exclusão
total da conta. Ainda faltam DPO, registro das operações de tratamento e
contratos com os suboperadores — ver `docs/PRIVACY.md`, seção 8. A
persistência local JSON e o modo demo não são adequados para produção.
Consulte `SECURITY.md` e planeje a migração para banco seguro antes
de expor a API publicamente.

---

## Deploy (produção)

Deploy com Docker Compose (API + web + Postgres + Redis): veja o passo a
passo em [`docs/DEPLOY.md`](docs/DEPLOY.md) — pré-requisitos, variáveis de
ambiente, migrations, checagem de `/health` e `/ready`, rollback e backup.

```bash
cp .env.example .env   # preencha JWT_SECRET e POSTGRES_PASSWORD
docker compose -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml run --rm migrate
curl -s http://localhost/health
```

---

## Verificações

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

---

## Licença

MIT — veja `LICENSE`. Adequado para adoção ampla, inclusive uso comercial.
