# InterviewIA — DEV-PLAN (Fase 1: Fundação) — auditoria e desenho pronto para aplicar

## Fase 4 — aplicada em 2026-12-04 (SaaS, LGPD, deploy e CI)

> Três frentes em paralelo + integração do coordenador. Sem push, sem
> chaves reais, sem cobrança real. Verificação final integrada:
> typecheck ✅, lint ✅, testes ✅ (**167 no total: api 87, providers
> 73, shared 7**), build ✅ (todos os workspaces). Smoke test ao vivo em
> modo demo: JSON 17/17 checks e Postgres 11/11 checks, 0 erros no log.
> Migrations 0003 (billing) e 0004 (consent) aplicadas no Postgres local
> e re-aplicadas para provar idempotência — 15 tabelas no total. Dados de
> teste removidos do banco ao final (0 linhas restantes).
>
> Correção do coordenador na integração: o endpoint `POST /api/v1/retrieve`
> agora chama `embedQuery()` — antes os embeddings salvos no upload nunca
> eram usados no ranking, porque a consulta não era embutida. Sem provider
> configurado, `embedQuery` devolve null sem rede e o retrieve continua em
> keyword; com provider, o ranking usa cosseno (`mode: 'vector'`).
> Achado no smoke test: dois servidores de teste antigos (das Fases 1–3)
> ainda escutavam na porta 3101 porque o `kill` do PID do shell não mata
> o filho `tsx` — foram encerrados manualmente; o smoke em Postgres foi
> refeito depois disso e passou 11/11.

### Cobrança (Stripe) + LGPD
- `apps/api/src/billing.ts` (novo plugin): planos free (5 sessões/mês,
  30 min áudio/mês, 3 documentos, 1 agente), pro (100/600/50/5, R$ 49/mês)
  e teams (1000/5000/500/25, R$ 149/mês). Rotas: `GET /billing/plans`,
  `POST /billing/checkout` (mock sem `STRIPE_SECRET_KEY`; Checkout
  Session real via fetch com a chave só no header `Authorization`),
  `POST /billing/webhook` (HMAC SHA-256 do `Stripe-Signature` sobre o
  corpo bruto, tolerância 5 min; sem `STRIPE_WEBHOOK_SECRET`, 503 em
  produção e só aceito com `BILLING_MOCK_WEBHOOK=true` explícito),
  `GET /billing/subscription`, `GET /billing/usage` e
  `POST /billing/usage/check` (402 `PLAN_LIMIT_EXCEEDED` ao estourar).
  O checkout mock antigo foi removido de `platform.ts`.
- Persistência: `subscriptions`, `usage_counters` (migration 0003) e
  `consent_records` (migration 0004). Sem `DATABASE_URL`, billing/LGPD
  usam sidecars JSON (`billing.json`/`consent.json`) com escrita
  serializada; com Postgres, Drizzle direto (caminho Postgres validado
  na integração: smoke 11/11).
- LGPD (`apps/api/src/lgpd.ts`, novo plugin): `POST /consent/audio`
  (201, timestamp/escopo/versão da política), `GET /consent`,
  `POST /consent/:id/revoke` (idempotente, respeita o dono).
  `GET /api/v1/export` agora inclui perfis, documentos (+ chunks),
  sessões (+ turnos), consentimentos, assinatura e uso;
  `DELETE /api/v1/me` apaga tudo (verificado nos arquivos e no banco).
  `docs/PRIVACY.md` (novo, pt-BR): dados/base legal, retenção (nada de
  áudio/transcrição persistido por padrão), direitos do titular (art. 18)
  e o que falta para produção (DPO, DPA).
- Testes: `billing.test.ts` + `lgpd.test.ts` (23: HMAC válido/inválido/
  adulterado/velho, limites dos 4 kinds, export/delete completos).
- Pendente: ligar o enforcement ao `POST /api/v1/sessions` e ao proxy de
  áudio (hoje a verificação vive em `/billing/usage/check` + helpers
  `checkPlanLimit`/`recordUsage`); o gate de captura da extensão ainda
  não consulta o consentimento registrado na API (documentado em
  `docs/PRIVACY.md`, seção 8).

### Deploy e CI
- `apps/api/Dockerfile` (multi-stage, `node:22-alpine`, usuário
  não-root, `HEALTHCHECK` em `/health`) e `apps/web/Dockerfile`
  (build Vite + `nginx:1.27-alpine` na porta 8080, proxy de `/api/`,
  `/v1/` com upgrade de WebSocket, `/health`, `/ready`, `/docs`).
  `docker-compose.prod.yml` (novo): api + web + postgres + redis +
  `migrate` one-shot, healthchecks, volumes nomeados, segredos só via
  `${VAR}`/`.env` (falha cedo se faltar). `.dockerignore` (novo, raiz):
  exclui `.env`, `.git`, `node_modules`, `dist` e `data` do build.
- CI (`.github/workflows/ci.yml`): jobs existentes intactos; job `test`
  com serviço Postgres pgvector; job novo `migrations` (aplica as
  migrations 2x e verifica as 15 tabelas + extensão `vector`); job novo
  `docker-build` (build das duas imagens, sem push, cache BuildKit).
- `docs/DEPLOY.md` (novo, pt-BR): pré-requisitos, tabela completa de env,
  primeiro deploy, verificação, atualização, domínio + TLS, como ligar
  Deepgram/Anthropic/Stripe/Whisper depois, rollback, backup/restore.
- Achado: a API compilada não sobe com `node` puro (`@interviewia/shared`
  e `@interviewia/providers` têm `main: ./src/index.ts`) — o Dockerfile
  compila os pacotes para JS + `.d.ts` com `--strict` dentro da imagem,
  sem tocar no repo; e `VITE_API_URL` não aceita `/` (gera `//api/...`),
  por isso o default é vazio (fallback para o host) — ver `DEPLOY.md`.
- Não validado: `docker build` das imagens (sem Docker nesta VM) e deploy
  real num VPS/TLS — ficam para o primeiro deploy acompanhado.

### Frente: evento de sugestão na extensão + embeddings no upload

> Frente do worker da Fase 4: (1) o `/v1/stream` passa a emitir o evento
> `answer` e a extensão o exibe; (2) o upload de documentos gera e
> persiste embeddings quando houver provider configurado. Sem chaves, tudo
> continua em modo demo e sem rede. Nenhum push, nenhuma chave real usada.
> Verificação: typecheck ✅ (api, providers, extension), testes ✅ (api 64,
> providers 73), build ✅ (extension).

### Evento `answer` no `/v1/stream`
- `stream.ts` agora gera a sugestão após a tradução: no `translator.on
  ('final')`, depois de enviar `translated`, chama `llm.answer(texto
  original, contexto)` e emite `{type:'answer', id, text, latency_ms,
  speaker, at}` — o mesmo formato que o console web já consome em
  `/v1/realtime` e `/v1/audio-stream`. Uma resposta por turno (`id` =
  nº do turno, com guarda anti-duplicação); `latency_ms` mede só a
  geração da resposta. Falha do LLM emite `ANSWER_FAILED` sem derrubar
  a sessão nem repetir a tradução.
- LLM: `ANTHROPIC_API_KEY` → `AnthropicProvider`; sem ela → `MockLlm`
  (demo, mesmo critério de `index.ts`). Injetável via
  `registerStream(app, {createLlmProvider})` para testes.
- Mensagem `configure` do cliente agora é respeitada: `context` (perfil)
  alimenta a resposta e `mode: 'translate'` desliga a sugestão (só
  tradução); o padrão é `mode: 'assist'`. `streamEventOut` aceita
  `'answer'` (+ `id`, `latency_ms`).
- Correção junto: o `Buffer` do `ws` pode chegar com `byteOffset` ímpar
  (ex.: após um frame de texto como `configure`) e `new
  Int16Array(buf.buffer, ...)` estourava `RangeError` — agora o áudio é
  copiado para um buffer alinhado (`new Uint8Array(buf)`) e frames com
  tamanho ímpar são rejeitados com 1009.
- Testes: `stream.test.ts` (+4) — answer após translated com id/latência/
  falante e contexto do `configure`; uma por turno com ids crescentes;
  modo translate sem sugestão; falha do LLM → `ANSWER_FAILED` com sessão
  aberta. Providers mockados, sem rede.

### Extensão — sugestão de resposta visível
- `offscreen.ts`: o evento `answer` não está no `apiStreamEventOut` do
  shared (fora do escopo desta frente), então o `safeParse` o descartava;
  agora há uma rota direta antes da validação que repassa só os campos
  conhecidos (`text`, `id`, `latency_ms`, `speaker`, `lang`, `at`) ao
  sidepanel. Nada muda em `partial`/`final`/`translated`.
- `sidepanel.ts/html/css`: área dedicada "Sugestão de resposta" (antes um
  aviso de que a sugestão só existia no console web) exibe o texto, com
  meta "Pergunta de Pessoa N · X ms" e botão "Copiar sugestão".
- Reconexão: a sugestão **não** some ao reconectar nem ao parar a
  captura — fica em memória e em `chrome.storage.local`
  (`interviewia_last_answer_v1`), restaurada ao reabrir o painel; só
  "Apagar dados locais" ou uma nova sugestão a substituem.

### Embeddings no upload
- `packages/providers/src/embeddings.ts`: novo `HttpEmbeddingProvider`
  genérico (API estilo OpenAI: `POST {input, model}` →
  `{data:[{embedding}]}`), `resolveEmbeddingConfig()` /
  `createEmbeddingProvider()` e exports no barril. Config por env:
  `EMBEDDINGS_API_URL` (obrigatória para ligar), `EMBEDDINGS_API_KEY`
  (opcional — servidores locais sem auth), `EMBEDDINGS_MODEL` (padrão
  `text-embedding-3-small`, 1536 dims). Sem `EMBEDDINGS_API_URL`, a
  factory devolve `NoopEmbeddingProvider` e nenhuma rede é chamada.
  Vetores com dimensão inválida viram null; HTTP não-OK lança (quem
  chama trata). Testes: `embeddings.test.ts` (+10, fetch mockado).
- `rag.ts`: novo `embedChunks(chunks, provider?)` (sem provider
  configurado devolve nulls sem rede) e `embedQuery(query, provider?)`
  para o retrieve vetorial. Testes em `rag.test.ts` (+3): sem config →
  null/keyword; com provider mockado → vetores salvos na ordem e
  retrieve em modo `vector` (o cosseno decide, não a keyword).
- `store.ts`: novo `Store.updateDocumentChunkEmbeddings(documentId,
  embeddings)` (JsonStore e DbStore; nulls ignorados, por chunkIndex).
  Teste em `document-chunks.test.ts` (+1).
- `platform.ts` (só o endpoint `POST /api/v1/documents`): após
  `createDocumentChunks`, chama `embedChunks()` e persiste os vetores;
  falha de embeddings nunca derruba o upload (log + segue keyword). A
  resposta ganha `mode: 'vector-retrieval' | 'local-keyword-retrieval'`
  e `embeddings: <nº de vetores salvos>`.

### O que agora funciona sem chave
- `/v1/stream` emite `answer` em modo demo (`MockLlm`, sem rede) e a
  extensão mostra a sugestão; upload segue com embeddings NULL e
  retrieve por keyword, como antes.
- **Resolvido na integração do coordenador**: o endpoint
  `POST /api/v1/retrieve` agora chama `embedQuery()` — com embeddings
  salvos e provider configurado, o ranking usa cosseno
  (`mode: 'vector'`); sem provider, cai para keyword.
- **Bloqueado aguardando chaves**: STT/tradução/diarização reais
  (Deepgram/Anthropic), embeddings reais e Stripe real — basta definir
  `DEEPGRAM_API_KEY`, `ANTHROPIC_API_KEY`, `EMBEDDINGS_API_URL` (+
  `EMBEDDINGS_API_KEY` se o endpoint exigir) e as chaves Stripe no `.env`
  para ligar tudo sem mudar código.

## Fase 3 — aplicada em 2026-12-04 (RAG com chunks persistidos + produto)

> Integração final do coordenador: duas frentes entregues em paralelo e
> integradas — backend (RAG + endpoints de produto) e frontend (console web
> + extensão). Verificação final integrada: typecheck ✅ (repo inteiro),
> lint ✅, testes ✅ (126 no total: api 56, providers 63, shared 7), build
> ✅ (todos os workspaces). Smoke test ao vivo em modo demo: 16/16 checks
> em modo JSON e 16/16 em modo Postgres. Nenhum push, nenhuma chave real
> usada. Correção do coordenador na integração: ids `:id` fora do formato
> UUID agora devolvem 404 no `preHandler` (antes o DbStore estourava 500
> por sintaxe inválida de uuid); teste de regressão em
> `sessions.test.ts`.

### RAG — chunks persistidos no upload
- `POST /api/v1/documents` usa `chunkText()` de `rag.ts` (1000/100) e
  persiste os chunks via novo método `Store.createDocumentChunks()`.
  JsonStore guarda os chunks no JSON (com derivação do texto como fallback
  para documentos antigos); DbStore insere em `document_chunks`
  (embedding NULL, `NoopEmbeddingProvider`, sem rede).
- `POST /api/v1/retrieve` já usava `listDocumentChunks` — agora recebe os
  chunks reais do Postgres; responde `mode: 'keyword'` e
  `embeddings: 'noop-pending-key'` (vira `'vector'` quando houver
  embeddings). `deleteDocument`/`deleteAccount` removem os chunks junto.
- Testes: `document-chunks.test.ts` (6) — upload persiste chunks com
  overlap, fallback de derivação, reindexação, remoção junto com o
  documento/conta.

### Produto — endpoints novos (platform.ts, existentes intactos)
- `GET /api/v1/sessions/:id` (detalhe com turnos), `GET /api/v1/sessions`
  com `?q=&profileId=&from=&to=`, `PATCH /api/v1/profiles/:id`,
  `POST /api/v1/sessions/:id/end`, `GET /api/v1/sessions/:id/export?format=json|txt`
  (txt legível com falante, hora, original/tradução/resposta; formato
  inválido → 400). Novos métodos na Store: `getSession`,
  `searchSessions`, `endSession`, `updateProfile` (JsonStore e DbStore).
  `POST /sessions/:id/turns` grava `createdAt` no turno.
- Testes: `sessions.test.ts` (12, inclui regressão UUID malformado → 404).

### Produto — console web e extensão
- Web (`apps/web/src/platform.ts`, `history.tsx`, `profiles.tsx`,
  `main.tsx` reescrito em formato legível): Histórico (lista, busca,
  detalhe com turnos, excluir, exportar JSON/TXT, encerrar sessão),
  Perfis (criar/editar/excluir, "usar este perfil" grava contexto em
  `copilot-context`), upload de documentos/CV com nº de chunks, selo
  demo via `GET /api/v1/capabilities`. Fallbacks quando o endpoint ainda
  não existia no backend (detalhe via lista, export local) — hoje todos
  os endpoints existem, então os fallbacks não são mais usados.
- Extensão (`sidepanel.ts/html/css`, `offscreen.ts`): selo "Modo demo",
  caixa de erro visível (antes `extension.error` não era exibida),
  chip "Reconectando…", falante `Pessoa N` nas linhas e na linha
  "Falante atual" (offscreen repassa `speaker`/`speakers` que o schema
  descartava). Correção: `sidepanel.css` não era importado — agora é
  empacotado. Consentimento obrigatório e "Apagar dados locais" intactos.
  A sugestão de resposta na extensão depende de o backend emitir um
  evento de resposta no `/v1/stream` — hoje ela aparece só no console web.
- Verificação do frontend: `typecheck` e `build` ✅ em web e extension;
  `vite preview` serviu o web com HTTP 200.

### O que agora funciona sem chave
- Upload de CV/documento → chunks persistidos → retrieve sobre os chunks;
  histórico completo de sessões com busca e exportação; perfis editáveis
  usados como contexto no streaming; extensão com o fluxo completo em
  modo demo.
- **Bloqueado aguardando chaves**: STT real, tradução real, diarização
  real e embeddings/RAG vetorial (basta definir `DEEPGRAM_API_KEY` e
  `ANTHROPIC_API_KEY` no `.env`; a auto-detecção da Fase 2 liga tudo).
- **Fase 4**: Stripe real, LGPD, deploy e CI. Não prometido: microfone
  virtual, desktop completo, TTS, evento de sugestão (`answer`) no
  `/v1/stream` para a extensão.

## Fase 2 — aplicada em 2026-12-04 (provedores reais prontos, streaming, RAG + diarização)

> Integração final do coordenador: as três frentes foram entregues e
> integradas; os fallbacks locais que o agente de streaming criou
> defensivamente foram removidos — `stream.ts` e `index.ts` agora usam
> diretamente `resolveSttConfig` / `resolveTranslationConfig` /
> `describeProviders` do pacote de providers (também re-exportados pelo
> barril `@interviewia/providers`). Verificação final integrada: typecheck
> ✅ (repo inteiro), lint ✅, testes ✅ (108 no total: api 38, providers
> 63, shared 7), build ✅. Smoke test ao vivo: modo demo (JSON) com
> `/health` e `/ready` reportando `providers: {stt: fake, translation:
> demo, diarization: false, demo: true}` e modo Postgres com `storage:
> postgres`, 0 erros no log. Nenhum push, nenhuma chave real usada.

### Provedores (Deepgram / Anthropic / Whisper)
- **Auto-detecção com fallback seguro** (`provider-factory.ts`):
  `resolveSttConfig()` / `resolveTranslationConfig()` /
  `describeProviders()` — STT: `DEEPGRAM_API_KEY` → deepgram, senão
  `WHISPER_URL` → whisper, senão fake; tradução: `ANTHROPIC_API_KEY` →
  anthropic, senão demo. Overrides `STT_PROVIDER` / `TRANSLATION_PROVIDER`;
  tipo forçado sem chave volta para fake/demo com `reason`, nunca lança
  erro no boot. Chave vazia ou só espaços = ausente.
- **Deepgram** (`deepgram-stt.ts`): modelo nova-3 (`DEEPGRAM_MODEL`),
  `smart_format`, `diarize=true`, `endpointing=300`,
  `utterance_end_ms=1000`; parse de `alternative.words[].speaker` →
  `speaker` dominante, `speakers[]` e `confidence` nos eventos; timeout
  de conexão 10s; erros mapeados (auth 4001/4003/1008, créditos 4002,
  rate-limit 4008/4029); reconexão até 3x com backoff exponencial só
  para erros transitórios; keepalive a cada 10s; `stop()` idempotente.
- **Anthropic** (`anthropic-translation.ts`): timeout 15s, retry até 2x
  só para 429/5xx (timeout não retenta); erros mapeados
  (`ANTHROPIC_AUTH_FAILED`, `ANTHROPIC_CREDITS_REQUIRED`,
  `ANTHROPIC_RATE_LIMIT`, `ANTHROPIC_MODEL_UNAVAILABLE`,
  `TRANSLATION_FAILED`); atalho same-language sem rede.
- **Whisper** (`whisper-stt.ts`): timeout 10s, 1 retry transitório; VAD
  configurável (`WHISPER_VAD_THRESHOLD`, `WHISPER_SILENCE_MS`,
  `WHISPER_MAX_SEGMENT_MS`, defaults atuais mantidos).
- Testes: `provider-factory.test.ts` (25), `deepgram-stt.test.ts` (11,
  WebSocket mockado), `anthropic-translation.test.ts` (12, fetch
  mockado) — sem rede real nem chaves reais.

### Streaming
- **`/v1/stream`** (`stream.ts`): Deepgram passa a ser opção (antes só
  Whisper/fake); `audio_ready` expõe o provider efetivo `{stt,
  translation, diarization, demo}`; `partial`/`final`/`translated`
  propagam `speaker`/`confidence`/`speakers`; erro de start do
  STT/tradutor não derruba a sessão (`STT_START_FAILED` /
  `TRANSLATION_START_FAILED`); latência por turno padronizada
  (`sttLatency_ms` do primeiro frame ao `final`; `total = stt +
  translation`). Limites preservados (frame 64KB, total 96MB, idle 30s,
  5 conexões/cliente). Injeção de mocks via `registerStream(app,
  {createSttProvider, createTranslationProvider})` para testes.
- **`/v1/audio-stream`** (`audio-stream.ts`): reconexão do upstream
  Deepgram até 2 tentativas (backoff 1s/2s), nunca para 401/403/402;
  evento `reconnecting` e `audio_ready` com `resumed: true`; áudio
  durante a reconexão é bufferizado (limite 256KB); ticket sem chave
  mantém 503 `DEEPGRAM_NOT_CONFIGURED` com `demo_stream: '/v1/stream'`;
  speaker dominante por utterance em `transcript`/`translation`/`answer`.
- **`/health` e `/ready`** (`index.ts`): reportam `providers: {stt,
  translation, diarization, demo}` — só tipos e booleanos, nenhum valor
  de chave. Testes: `stream.test.ts` (+5), `audio-stream.test.ts`
  (novo, 6, com upstream mockado).

### RAG + diarização

- **Embeddings** (`packages/providers/src/embeddings.ts`, novo): contrato
  `EmbeddingProvider` (1536 dims, `configured`, `embed(texts)`), implementado
  só pelo `NoopEmbeddingProvider` (`configured=false`, devolve nulls, nunca
  chama rede). Provider real de embeddings não foi criado: sem chave não há
  como gerar embeddings reais — fica para a Fase 3.
- **RAG** (`apps/api/src/rag.ts`, novo): `chunkText` (1000/100 por padrão),
  `cosineSimilarity`, `scoreChunks` (cosseno quando há embedding válido,
  senão keyword por sobreposição de palavras) e `retrieveRelevant`
  (ordenado, top 5, descarta score 0). Testes em `apps/api/src/rag.test.ts`.
- **Diarização**: `turns` ganha `speaker` (integer, nullable) e `confidence`
  (real, nullable) — schema (`apps/api/src/schema.ts`) + migration
  `apps/api/drizzle/0002_diarization.sql` (aplicada no Postgres local;
  colunas confirmadas por query). `POST /api/v1/sessions/:id/turns` aceita
  `speaker`/`confidence` opcionais e persiste via `addTurn` (JsonStore e
  DbStore). O proxy de áudio já pedia `diarize=true` ao Deepgram (Fase 1);
  sem `DEEPGRAM_API_KEY`, a diarização continua mock.
- **Store** (`apps/api/src/store.ts`): `listDocumentChunks(documentId)` na
  interface e nas duas implementações — JsonStore deriva os chunks do texto
  em memória (fatias de 1000 chars); DbStore lê `document_chunks`.
  `document_chunks` ainda não é populado no upload (Fase 3); por isso, com
  Postgres, `/retrieve` usa o fallback keyword sobre o texto do documento.
- **Retrieve** (`POST /api/v1/retrieve`): passa a usar `retrieveRelevant()`
  sobre os chunks via `listDocumentChunks`, com fallback para o keyword da
  Fase 1 quando não há chunks. Responde `mode: 'keyword' | 'vector'` (hoje
  sempre `'keyword'`, sem embeddings) + `embeddings: 'noop-pending-key'`.
- **Capabilities**: `diarization: 'deepgram-when-configured'` (ou `'mock'`
  sem chave) e `rag: 'keyword-now-vector-when-embeddings'`.
- **Env** (`.env.example`, seção 2): `STT_PROVIDER`, `DEEPGRAM_MODEL=nova-3`,
  `DEEPGRAM_DIARIZE=true`, `WHISPER_URL`, `TRANSLATION_PROVIDER`,
  `EMBEDDINGS_PROVIDER=noop` (embeddings reais pendentes de chave, Fase 3).
- **Verificação**: `npm run test -w @interviewia/api` e `npm run typecheck
  -w @interviewia/api` (resultados no relatório final da Fase 2).
- **Bloqueado aguardando chaves**: STT real (Deepgram), tradução real
  (Anthropic), diarização real e embeddings/RAG vetorial.

> **APLICADO em 2026-12-04** com aprovação explícita do usuário ("pode aplicar").
> Código em `~/workspace/interviewAI`; o plano abaixo foi seguido, com duas
> adaptações registradas: (1) o `refreshToken` continua no corpo das respostas
> de auth (além do cookie HttpOnly), porque o web atual o guarda em
> localStorage — clientes novos devem usar o cookie; (2) `live-turns.ts`
> também foi corrigido (traduções defasadas descartadas), pois seus testes
> já falhavam antes da Fase 1. Verificações e resultados no relatório final
> da Fase 1 (mensagem do agente).

> Data: 2026-12-04. Repo: https://github.com/rhenanteix/interviewAI — commit ea8c6bebccf51293b8c969d200e964e17189c18c
> Cópia persistente (feita antes do bloqueio de segurança): `~/workspace/interviewAI` — remote `origin` preservado (`https://github.com/rhenanteix/interviewAI.git`).
> **Bloqueio:** o conteúdo clonado falhou numa verificação de risco de execução. Por isso NÃO foram executados `git`/`npm`/`docker`, build, testes, nem edições dentro do clone. Nada foi feito push. Nenhuma chave real foi usada, pedida ou inventada.
> Este arquivo fica FORA do clone (`~/workspace/DEV-PLAN-interviewAI.md`) e deve ser copiado para `docs/DEV-PLAN.md` dentro do repo somente após aprovação explícita do usuário para prosseguir apesar do risco.

## 1. Auditoria — o que foi verificado por leitura (sem executar código)

### 1.1 O que está pronto (0.1.x)
- Monorepo npm workspaces: `apps/api`, `apps/web`, `apps/landing`, `apps/extension`, `apps/desktop` (scaffold), `packages/providers`, `packages/shared`.
- API Fastify em `apps/api/src/index.ts` (68 linhas, minificada/compacta): valida env com Zod (`JWT_SECRET` ≥32, `API_PORT`, `CORS_ORIGINS`, `DATA_FILE`, chaves opcionais), registra CORS, WebSocket, `registerPlatform`, `registerAudioStream`, `registerStream`; `/health`, `/ready`, `/v1/ws-ticket` (ticket 30s, uso único, limite 1000) e `/v1/realtime` (texto, modo assist/translate, `processTurn`).
- `apps/api/src/platform.ts` (65 linhas, compacta): auth JWT (register/login/refresh), CRUD de profiles, documents (upload PDF/DOCX/TXT, chunk 1000 chars, keyword retrieval), sessions + turns, workspaces/memberships, export, delete account, billing mock, integrations mock, audit. Persistência: JSON local em `DATA_FILE` (padrão `./data/local.json`), com `persist()` em fila.
- `apps/api/src/stream.ts` (309 linhas): `/v1/session` (JWT `type:'stream'`, 5 min, uso único) e `/v1/stream` WebSocket — limites já bons: 5 conexões/cliente, frame ≤64 KB, total ≤96 MB/sessão, idle 30 s, TTL 5 min. STT via factory (`WHISPER_URL` → Whisper, senão fake); tradução via factory (`ANTHROPIC_API_KEY` → Anthropic, senão demo).
- `apps/api/src/live-turns.ts` (59 linhas): filas limitadas de tradução (máx. 6 concorrentes) e resposta (1 por vez), `ProviderError` permanente desabilita o turno — bom desenho anti-cascata.
- `apps/api/src/pipeline.ts` (10 linhas): `MockLlm.translate/answer` + `processTurn` (Promise.all, mede latência). `provider.ts` (22 linhas): `AnthropicProvider` com timeout 15 s, erros mapeados (créditos, auth, modelo, rate-limit).
- `packages/providers`: `FakeSttProvider` (transcrições simuladas fixas, a cada 8000 amostras), `FakeTranslationProvider` (dicionário mínimo olá/entrevista/técnico, senão sufixo `[lang]`), `WhisperSttProvider`, `DeepgramSttProvider`, `AnthropicTranslation`, `StreamingTranslation`, factory por env.
- `apps/api/src/schema.ts`: **esboço Drizzle já existe** — `users`, `profiles`, `sessions`, `turns` — mas NÃO é usado por `platform.ts` (que usa JSON). Não há `documents`, `refresh_tokens`, `workspaces`, `memberships`, nem `vector` (pgvector), nem migrations, nem `drizzle.config`.
- `docker-compose.yml`: `postgres: pgvector/pgvector:pg16` (user/db `copilot`, porta 5432, volume `pgdata`), `redis:7-alpine` (6379), `whisper` com profile `local` (8080). **Não há serviço da API nem do web no compose.**
- Extensão Chrome MV3 (`apps/extension/src`): side panel, background, offscreen, AudioWorklet (downmix mono, resample 16 kHz, PCM16) — consentimento no primeiro uso e botão apagar dados, conforme README.
- Testes existentes (vitest): `pipeline.test.ts`, `stream.test.ts`, `live-turns.test.ts`, `fake-stt.test.ts`, `fake-translation.test.ts`, `whisper-stt.test.ts`, `extension.test.ts`.

### 1.2 Lacunas da Fase 1 (confirmadas por leitura)
1. **Postgres/Drizzle não ligado:** `schema.ts` é esboço sem uso; sem `DATABASE_URL` no `envSchema`/`index.ts`; sem migrations; sem `pgvector`; sem `documents`/`refresh_tokens`/`workspaces` no schema.
2. **Auth frágil para produção:** em `platform.ts`, `secret = process.env.JWT_SECRET || 'LOCAL_DEMO_ONLY_CHANGE_ME'` (fallback inseguro); access 15 min e refresh 7 dias devolvidos **no corpo JSON** (não em cookie HttpOnly); refresh sem rotação/revogação e sem armazenamento (qualquer refresh válido vale até expirar, mesmo após logout/`DELETE /me`); `index.ts` usa o mesmo segredo; `stream.ts` cria `userId` aleatório (`randomUserId()`) sem vínculo com conta — sessão de streaming não é do usuário autenticado.
3. **Pipeline demo fraco:** `MockLlm.translate` só prefixa `[DEMO · tradução simulada para …]`; `FakeTranslationProvider` só traduz 3 palavras; `FakeSttProvider` repete 5 frases fixas, sem relação com o áudio. `processTurn` não usa `documents`/RAG — `answer()` recebe só `context` de texto livre da sessão.
4. **Sem fallback documentado:** README diz que Postgres “não conectado por padrão”, mas não há código de detecção de `DATABASE_URL` nem fallback explícito.
5. **Outros (fora da Fase 1, não mexer agora):** STT real (Deepgram), LLM real (Anthropic), Stripe real, microfone virtual, LGPD, deploy, CI.

## 2. Fase 1 — desenho aprovado para implementar (após aprovação do usuário)

### 2.1 Banco — schema Drizzle + pgvector (novo `apps/api/src/schema.ts`)
Manter as tabelas existentes e completar. Tipos: `uuid` PK `defaultRandom()`, `text`, `timestamp defaultNow()`, `boolean`, `integer`, `vector(1536)` via `pgvector` (extensão habilitada na migration 0001).
- `users`: id, email unique, password_hash, name, created_at, updated_at.
- `refresh_tokens`: id, user_id FK → users (cascade), token_hash (SHA-256 do token, nunca o token em claro), expires_at, revoked_at nullable, created_at, user_agent/ip opcionais.
- `workspaces`: id, name, owner_id FK → users, created_at.
- `memberships`: id, user_id, workspace_id, role (`owner|admin|member`), unique(user_id, workspace_id).
- `profiles`: id, user_id FK, workspace_id FK nullable, name, context (≤20000), target_lang default `pt-BR`, tone default `neutral`, created_at.
- `documents`: id, user_id FK, workspace_id nullable, name, size, chunks int, text (cap 200000), embedding `vector(1536)` nullable (para Fase 4; sem chave, fica NULL), created_at.
- `document_chunks`: id, document_id FK (cascade), chunk_index int, chunk text, embedding `vector(1536)` nullable.
- `sessions`: id, user_id FK, profile_id FK nullable, workspace_id nullable, mode (`assist|translate`), consent boolean default false, store_transcript boolean default false, started_at, ended_at nullable.
- `turns`: id, session_id FK (cascade), original, translation nullable, answer nullable, latency_ms nullable, created_at.
- Índices: `users.email` unique, `profiles.user_id`, `documents.user_id`, `sessions.user_id`, `turns.session_id`, `refresh_tokens.token_hash`.

### 2.2 Migrations
- Criar `apps/api/drizzle.config.ts` (schema `./src/schema.ts`, out `./drizzle`, dialect `postgresql`, `DATABASE_URL` do env) e `apps/api/drizzle/0001_foundation.sql` (CREATE EXTENSION `vector`; CREATE TABLEs acima; índices).
- Script em `apps/api/package.json`: `"db:generate": "drizzle-kit generate"`, `"db:migrate": "tsx src/db/migrate.ts"` (novo arquivo que lê `DATABASE_URL` e roda as migrations; falha explícita se `DATABASE_URL` ausente — nunca migrar o JSON).
- `docker-compose.yml`: manter postgres/redis/whisper; adicionar `DATABASE_URL=postgres://copilot:copilot@postgres:5432/copilot` como exemplo no `.env.example` (sem senha real nova; manter `copilot/copilot` só para dev local) e documentar `docker compose up -d postgres redis`.

### 2.3 Persistência — `apps/api/src/store.ts` (novo) + `platform.ts` adaptado
- Interface `Store` com os mesmos métodos hoje embutidos no JSON: `findUserByEmail`, `createUser`, `findUserById`, `createProfile/listProfiles/deleteProfile`, `createDocument/listDocuments/deleteDocument`, `createSession/listSessions/addTurn/deleteSession`, `createWorkspace/listMemberships/invite`, `audit`, `deleteAccount`, `createRefreshToken/revokeRefreshToken/findRefreshToken`.
- Duas implementações: `JsonStore` (código atual de `platform.ts`, extraído sem mudar comportamento) e `DbStore` (Drizzle + `pg` pool).
- Seleção em `registerPlatform(app, store?)`: se `process.env.DATABASE_URL` estiver definida, tenta conectar e rodar `SELECT 1`; se falhar, loga aviso e cai para `JsonStore` (demo nunca quebra). Se não definida, usa `JsonStore` direto. `GET /ready` passa a reportar `storage: 'postgres' | 'json'` e `GET /api/v1/capabilities` idem.
- Não mudar a forma das respostas REST existentes; só a origem dos dados.

### 2.4 Auth endurecida — `apps/api/src/platform.ts` + `index.ts` + `stream.ts`
- Remover o fallback `'LOCAL_DEMO_ONLY_CHANGE_ME'`: sem `JWT_SECRET` (≥32) a API não sobe (já é o comportamento de `index.ts`; estender para `platform.ts`/`stream.ts` via segredo injetado, não lido de env em cada arquivo).
- Login/register: devolver `accessToken` (15 min) no corpo (compatibilidade com o web atual) **e** `refreshToken` em cookie HttpOnly: `Set-Cookie: refresh_token=…; HttpOnly; Secure (em produção); SameSite=Lax; Path=/api/v1/auth; Max-Age=604800`. Manter o campo `refreshToken` no corpo só quando o cliente pedir `?cookie=false` (compat), documentado como legado.
- `POST /api/v1/auth/refresh`: aceitar refresh do cookie HttpOnly (preferencial) ou do corpo; verificar `kind:'refresh'`; consultar `refresh_tokens` por hash; se revogado/expirado → 401; **rotação**: revoga o token usado e emite novo par (access + refresh). `POST /api/v1/auth/logout`: revoga o refresh atual e limpa o cookie. `DELETE /api/v1/me`: revoga todos os refresh tokens do usuário.
- `POST /v1/ws-ticket` e `/v1/session`: aceitar Bearer **ou** cookie de access (o web pode passar a usar cookie); em `stream.ts`, vincular a sessão de streaming ao `sub` do usuário autenticado em vez de `randomUserId()`, mantendo o token de uso único de 5 min.
- Não quebrar o fluxo atual: Bearer continua válido; o web (`apps/web/src/api.ts` / `auth.tsx`) continua funcionando sem mudança obrigatória nesta fase.

### 2.5 Pipeline demo — sem chaves, sem quebrar `MockLlm`/`Fake*`
- `packages/providers/src/fake-translation.ts`: ampliar o dicionário pt↔en↔es para as frases mais comuns de entrevista (ex.: “conte-me sobre você”, “quais são seus pontos fortes”, “por que você quer trabalhar aqui”, “qual é a sua pretensão salarial”, “obrigado pela oportunidade”), com detecção simples de idioma de origem por palavras-chave; manter o sufixo `[lang]` só quando não houver tradução conhecida. Testes existentes devem continuar passando.
- `apps/api/src/pipeline.ts` (`MockLlm`): `translate()` usa o mesmo dicionário (importado de `packages/providers`, sem duplicar); `answer()` passa a (a) extrair do `context` (CV/documentos) as frases com maior sobreposição de palavras com a pergunta e citá-las como “com base no seu contexto: …”, (b) dizer explicitamente quando o contexto não cobre a pergunta, sem inventar experiência, (c) responder no idioma da pergunta. Manter o prefixo `[DEMO]` para deixar claro que não é LLM real.
- `packages/providers/src/fake-stt.ts`: manter as 5 frases simuladas, mas documentar que são fixture; não fingir transcrição real.
- `processTurn` continua com `Promise.all` e `latency_ms`; `live-turns.ts` não muda nesta fase.

### 2.6 Testes e verificação (a rodar APÓS aprovação, nesta ordem)
1. `npm install` (raiz, uma vez) — só após aprovação.
2. `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` — corrigir até passar.
3. Teste de fallback: sem `DATABASE_URL`, `npm run dev -w @interviewia/api` sobe e `/health` retorna `mode:'demo'`, `storage:'json'`; register/login/refresh funcionam.
4. Teste com banco: `docker compose up -d postgres` (se Docker disponível; se indisponível, registrar e manter o fallback), `DATABASE_URL=postgres://copilot:copilot@localhost:5432/copilot npm run db:migrate -w @interviewia/api`, subir a API e repetir register/login/refresh/logout + CRUD de profiles/documents/sessions, conferindo persistência no Postgres.
5. Teste de auth: refresh reutilizado após rotação → 401; logout → refresh inválido; cookie HttpOnly presente no login.

## 3. Como rodar (estado atual, sem as mudanças da Fase 1)
```bash
npm install
cp .env.example .env   # preencher JWT_SECRET (32+ caracteres)
npm run dev            # api :3001, web :5173, landing :5174
# Sem chaves e sem banco: modo demo (MockLlm + FakeStt/FakeTranslation, JSON local)
# Com banco (após a Fase 1): docker compose up -d postgres redis
#   DATABASE_URL=postgres://copilot:copilot@localhost:5432/copilot
#   npm run db:migrate -w @interviewia/api
```
Verificações: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`.

## 4. Pendente para as próximas fases (quando as chaves chegarem)
- Fase 2: Deepgram STT real (`DEEPGRAM_API_KEY`), Anthropic real (`ANTHROPIC_API_KEY`), streaming, diarização, quota.
- Fase 3: RAG com pgvector (embeddings + `document_chunks.embedding`), citação e anti-alucinação.
- Fase 4: Stripe real, planos, LGPD (consentimento, retenção, export/delete já parcialmente existentes), deploy, CI, observabilidade.
- Não prometer: microfone virtual, desktop completo, TTS.

## 5. Pergunta para o usuário (bloqueio de segurança)
O clone em `~/workspace/interviewAI` falhou numa verificação de risco de execução (código externo pode executar hooks ao rodar `git`/`npm`/`docker`). Para aplicar a Fase 1 acima — editar arquivos dentro do clone, rodar `npm install/typecheck/lint/test/build` e subir o Postgres via Docker — é necessária a aprovação explícita do usuário, em palavras simples: **“pode rodar e mexer no código do interviewAI mesmo com esse risco?”**
Sem essa aprovação, o trabalho entregue é esta auditoria + desenho detalhado, e nenhum código foi alterado nem testado.
