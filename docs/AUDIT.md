# AUDIT — InterviewIA — FASE 1 (diagnóstico e baseline)

**Data:** 2026-12-04
**Método:** somente leitura de arquivos. Nenhum comando foi executado dentro do repo — nada de git, npm, node, typecheck, lint, test, build ou Docker — porque a confirmação explícita do usuário para rodar/mexer no código novo (main `35c0aa8`) ainda estava pendente nesta etapa. Nada foi criado, editado ou apagado durante a auditoria, além deste próprio relatório.
**Base:** main remota `35c0aa8` (PR #1 e PR #3 mergeadas); local em `b5906f8` com README modificado e `docs/images/` não rastreados.

Arquivos lidos na íntegra: `README.md`, `package.json`, `.env.example`, `.gitignore`, `SECURITY.md`, `docker-compose.yml`, `docker-compose.prod.yml`, `.github/workflows/ci.yml` (cópia local), `apps/api/src/index.ts`, `platform.ts`, `stream.ts`, `audio-stream.ts`, `pipeline.ts`, `provider.ts`, `provider-errors.ts`, `live-turns.ts`, `rag.ts`, `billing.ts`, `lgpd.ts`, `store.ts`, `schema.ts`, `db/migrate.ts`, `billing.test.ts` (parcial), `apps/api/Dockerfile`, `apps/web/Dockerfile`, `apps/web/vite.config.ts`, `apps/web/src/main.tsx`, `streaming.tsx`, `audio-session.ts`, `api.ts`, `pcm-worklet.js`, `apps/extension/manifest.json`, `src/background.ts`, `sidepanel.ts`, `offscreen.ts`, `audio-worklet.ts`, `apps/desktop/main.cjs` + `package.json`, `packages/providers/src/provider-factory.ts`, `deepgram-stt.ts`, `anthropic-translation.ts`, `whisper-stt.ts`, `fake-stt.ts`, `fake-translation.ts`, `embeddings.ts`, `lang.ts`, `packages/shared/src/extension.ts`, `docs/ARCHITECTURE.md`, `docs/DEPLOY.md`, `docs/PRIVACY.md`, `docs/TESTING.md`.

Não revisados em detalhe: `apps/web/src/audio-lab.tsx`, `history.tsx`, `profiles.tsx`, `auth.tsx`, `landing.tsx`, `platform.ts` (web), `apps/extension/src/options.ts`, `popup.html`, `packages/providers/src/interfaces.ts`, `streaming-translation.ts`, `demo-dictionary.ts`, `docs/DEV-PLAN.md`, `docs/PLAN.md` e demais docs históricos, migrations SQL (só listadas), `apps/api/dist/`.

---

## 1. Inventário — arquivos e módulos relevantes

| Área | Arquivos principais |
|---|---|
| Monorepo | `package.json` (workspaces `apps/*`, `packages/*`), `package-lock.json`, `eslint.config.js` |
| API | `apps/api/src/index.ts`, `platform.ts` (REST `/api/v1/*`), `stream.ts` (`/v1/session`, `/v1/stream`), `audio-stream.ts` (`/v1/audio-ticket`, `/v1/audio-stream` → Deepgram), `pipeline.ts`, `provider.ts`, `live-turns.ts`, `rag.ts`, `billing.ts`, `lgpd.ts`, `store.ts` (JsonStore/DbStore), `schema.ts` (15 tabelas), `db/migrate.ts`, `drizzle/0001–0004.sql`, `Dockerfile` |
| Providers | `packages/providers/src/provider-factory.ts`, `deepgram-stt.ts`, `whisper-stt.ts`, `fake-stt.ts`, `anthropic-translation.ts`, `fake-translation.ts`, `embeddings.ts`, `demo-dictionary.ts`, `lang.ts` (`pt-BR\|en\|es` apenas), `interfaces.ts`, `streaming-translation.ts`, `fixtures/test-audio.wav` |
| Shared | `packages/shared/src/index.ts`, `extension.ts` (schemas Zod p/ extensão e WS) |
| Web | `apps/web/src/main.tsx`, `streaming.tsx`, `audio-session.ts`, `history.tsx`, `profiles.tsx`, `auth.tsx`, `audio-lab.tsx`, `api.ts`, `pcm-worklet.js`, `vite.config.ts` (base `/app/`, porta 5174), `Dockerfile` (Vite + nginx) |
| Landing | `apps/landing/src/main.tsx`, `style.css` (4 idiomas pt/en/es/zh-CN) |
| Extensão | `manifest.json` (MV3, `tabCapture`, `offscreen`, `sidePanel`, `storage`, `activeTab`), `src/background.ts`, `sidepanel.ts`, `offscreen.ts`, `audio-worklet.ts`, `options.ts`, `popup.html` |
| Desktop | `apps/desktop/main.cjs` (24 linhas), `package.json` (só `electron`, scripts `dev` e `build` fake) |
| Docs | `docs/ARCHITECTURE.md`, `DEPLOY.md`, `PRIVACY.md`, `TESTING.md`, `DEV-PLAN.md`, `PLAN.md`, `DECISIONS.md`, `STREAMING_TESTS.md`, `WHISPER_LOCAL.md`, `HALOVOICE_FEATURES.md`, `LANGUAGE_*`, `V07/V09_*`, `history/` + `docs/images/` (4 PNGs presentes no disco local) |
| CI/infra | `.github/workflows/ci.yml` (cópia local — ver §7), `docker-compose.yml` (dev), `docker-compose.prod.yml` (api+web+postgres+redis+migrate) |
| Testes | 18 arquivos: API 10, providers 7, shared 1. Zero testes em `apps/web`, `apps/landing`, `apps/extension` (fora o schema shared) e `apps/desktop` |

## 2. O que funciona

- **API Fastify + REST:** auth (register/login/refresh/logout, JWT access 15 min, refresh com rotação e revogação, hash SHA-256, cookie HttpOnly), perfis, documentos TXT/PDF/DOCX (20 MB), RAG por chunks, sessões, workspaces/invite, export LGPD, delete account. PreHandler exige Bearer em `/api/v1/*` (exceto auth e webhook) e retorna 404 para `:id` não-UUID antes de tocar o Postgres.
- **Persistência dupla:** `DbStore` (Drizzle + pgvector, 15 tabelas incl. `document_chunks vector(1536)`, `subscriptions`, `usage_counters`, `consent_records`) com fallback automático para `JsonStore`; migrations idempotentes `0001–0004`.
- **Streaming texto** (`/v1/realtime` + `/v1/stream`): tickets JWT single-use 5 min, sessão vinculada ao usuário, limites de frame (64 KB), total (96 MB) e 5 conexões/cliente, idle 30 s, latência por turno nos eventos, erro de provider não derruba a sessão.
- **Streaming áudio Deepgram** (`/v1/audio-stream`): proxy com chave só no servidor, diarização (`diarize=true`, `nova-3`, `endpointing=300`), reconexão até 2x (backoff 1 s/2 s) com buffer de 256 KB, KeepAlive, erros 401/402/403 fatais, 5xx transitórios, backpressure (`bufferedAmount > 256 KB` → erro fatal).
- **Providers com abstração real:** factory com auto-detecção + override + fallback seguro para demo, nunca quebra o boot; Deepgram com retry 3x só p/ transitórios, keepalive, `stop()` idempotente; Anthropic com timeout 15 s, retry só 429/5xx; Whisper local com VAD e 1 retry; embeddings com contrato 1536 dims (Noop + Http genérico).
- **RAG:** chunking 1000/100, chunks persistidos no upload, embeddings persistidos quando há provider, `retrieveRelevant` com cosseno quando há vetor, senão keyword; `embedQuery()` usado no `/retrieve`.
- **Resposta fundamentada:** `MockLlm.answer` e `AnthropicProvider.answer` usam só o contexto e dizem explicitamente quando ele não cobre a pergunta (`groundedQuotes`, `NO_CONTEXT`, `NO_COVERAGE`); prompt do Anthropic diz que o contexto é dado não confiável e para não seguir instruções embutidas nele.
- **Billing:** planos free/pro/teams, checkout Stripe real via fetch (chave só no header), webhook HMAC SHA-256 com tolerância 5 min e comparação em tempo constante, `effectivePlan` (só `active`/`trialing` vale), `checkPlanLimit`/`recordUsage` com contadores.
- **LGPD:** consentimento com escopo + versão da política (`CURRENT_POLICY_VERSION = '1.0'`), revogação idempotente com checagem de dono, export completo, exclusão total.
- **Web/extensão:** AudioWorklet PCM16 16 kHz com resampling linear, `AudioSession` com gates (`audio_ready` + `configured` antes de enviar áudio, flush de 150 ms no stop, monitor de silêncio), extensão com consentimento obrigatório no primeiro uso, indicador de captura, latências por turno, sugestão persistida em `chrome.storage.local`, reconexão WS com backoff até 30 s.
- **Deploy:** Dockerfiles multi-stage, compose de produção com healthchecks, `migrate` one-shot, nginx com proxy WS, TLS documentado como reverse proxy externo.

## 3. O que só funciona em modo demo (sem chaves)

Sem `DEEPGRAM_API_KEY` + `ANTHROPIC_API_KEY`: STT é `FakeSttProvider` — emite em loop 5 frases fixas em português a cada 8.000 amostras, sem relação com o áudio real; tradução é `FakeTranslationProvider` (dicionário pt/en/es + sufixo `[lang]`); sugestão é `MockLlm` (prefixo `[DEMO]`). O modo demo é identificado (badge no console/extensão, `demo: true` nos eventos, `/health` `mode: demo`), mas a UI de streaming não distingue visualmente transcrição simulada de real além do selo. `FakeSttProvider` não diariza. Whisper local exige container `whisper.cpp` à parte.

## 4. O que está incompleto

- **TTS próprio: inexistente.** Não há módulo TTS, provider, rota ou doc (`docs/TTS.md` não existe). O que existe é `speechSynthesis` do navegador lendo a sugestão (idioma fixo `en-US`) — sem streaming de áudio, segmentação, interrupção, preview ou métrica de latência.
- **Microfone virtual: inexistente.** Nenhum código, driver ou doc de dispositivo virtual em nenhuma plataforma.
- **Tradução vocal contínua / saída p/ Zoom/Meet/Teams: inexistente.** Nenhuma integração com essas plataformas. `docs/INTEGRATIONS.md` não existe.
- **Resumo pós-reunião: inexistente.** Só existe export de transcrição. Nada de resumo executivo, decisões, action items, timeline, nem perfis de reunião.
- **Modo evento/multiusuário: inexistente.** Não há salas, apresentador/ouvintes, idiomas por ouvinte, Q&A, moderador, SSE/WebRTC, nem uso de Redis (dependência instalada, mas nenhum arquivo lido importa `redis`).
- **Desktop: scaffold.** `main.cjs` (24 linhas) só abre uma janela apontando p/ `WEB_URL || http://localhost:5173`, sem preload/IPC, sem captura própria, sem overlay, atalhos, auto-update, empacotamento, assinatura, logs ou testes. `build` só imprime "Desktop scaffold".
- **Métricas/telemetria: inexistentes.** Não há módulo de métricas, endpoint, dashboard, trace/correlation ID, nem p50/p95/p99. Latência por turno existe só nos eventos WS e em `turns.latencyMs` (quase nunca preenchido).
- **Enforcement de plano: existe como endpoint, não é aplicado.** `POST /api/v1/billing/usage/check` existe, mas nenhuma rota o chama: `POST /api/v1/sessions`, `/v1/session`, `/v1/audio-ticket` e upload de documentos não validam limites. `recordUsage` nunca é chamado pelos fluxos de áudio. `GET /api/v1/usage` retorna `minutesBilled: 0` fixo e `mode: 'mock-metering'`.
- **Consentimento não é verificado na captura.** `activeConsent()` existe em `lgpd.ts`, mas nenhum fluxo de streaming o chama: nem `/v1/session`, nem `/v1/audio-ticket`, nem `/v1/stream`, nem `/v1/audio-stream`. O consentimento da extensão é só um booleano em `chrome.storage.local`, nunca registrado na API; o console web nem pede consentimento antes de `getUserMedia`/`getDisplayMedia`. Revogação também não interrompe sessões ativas.
- **Modos de sessão incompletos.** Só existem `assist` e `translate`. Não há `subtitle` nem `review`. Não há dicionário/glossário por perfil, remoção configurável de filler words, proteção de nomes próprios, detecção automática de idioma nem nível de cautela ajustável. `Lang` é só `pt-BR | en | es` — `zh-CN` aparece no streaming de áudio e na landing, mas não no tipo compartilhado.
- **RAG vetorial parcial.** Funciona quando `EMBEDDINGS_API_URL` está configurado; sem ele, tudo é keyword. O comentário no topo de `rag.ts` diz que o modo `vector` "hoje nunca acontece" — desatualizado após a Fase 4.
- **Integrações/webhooks: mock.** `POST /api/v1/integrations` e `/webhooks/register` gravam `status: 'mock-needs-oauth'` / `'mock-not-delivering'` e nunca entregam nada.

## 5. Não validado (depende de execução)

- **typecheck, lint, testes e build: NÃO VERIFICADOS.** O README afirma "167 testes (api 87, providers 73, shared 7)"; a contagem de arquivos (18) é compatível, mas o número e o resultado atual não foram verificados.
- **Docker build e deploy real com TLS: não validados.**
- **Fluxo real com chaves** (Deepgram/Anthropic/Stripe, webhook real, checkout real): nunca validado — não há chaves.
- **Extensão em Chrome real, desktop em Windows/macOS/Linux, áudio real com sotaques/ruído/interrupções:** sem evidência de teste manual documentado.
- **Whisper local end-to-end, migrações em produção:** sem evidência de validação.

## 6. O que quebra em produção (bugs e riscos concretos)

1. **Extensão não consegue sessão — bug de auth (alta).** `apps/extension/src/offscreen.ts:obterTokenSessao()` faz `POST /v1/session` sem header `Authorization`; `apps/api/src/stream.ts` exige Bearer e responde 401 `LOGIN_REQUIRED`. O offscreen entra em loop de reconexão e a extensão nunca transcreve via `/v1/stream`.
2. **CI da main está vermelho + workflow local ≠ workflow remoto (alta).** `test` e `secret-scanning` falharam na main `35c0aa8` e no PR #3; typecheck/lint passaram, build pulado. O `ci.yml` local já é o novo (Postgres service, `migrations`, `docker-build`, CodeQL v3 + gitleaks), mas a main remota roda o workflow antigo (128 linhas, sem Postgres, sem `DATABASE_URL`/`JWT_SECRET`) porque o `ci.yml` novo nunca foi mergeado — o GitHub App não tem permissão de Workflows. Secret-scanning: `github/codeql-action/*@v3` descontinuado; gitleaks nem roda.
3. **Falha de teste no CI — 1 asserção, causa não fechada (alta).** `apps/api/src/billing.test.ts:273`, "limite de documentos do free: 3 uploads, o 4º dá 402" — esperado 402, recebido 200. Hipóteses fundamentadas no código, não comprovadas: `getUsageSummary` conta documentos via um novo `JsonStore` que relê o arquivo do disco, enquanto os uploads passam pela instância longa da plataforma; e os testes de billing compartilham um único app/estado entre `describe`s (ordem-dependentes). Reprodução em ambiente igual ao CI é o próximo passo obrigatório.
4. **README com imagens quebradas na main (média).** `README.md` referencia `docs/images/*.png`; os 4 PNGs existem só no disco local (untracked) — nunca subiram. Na main remota, `docs/images` dá 404 e o hero aparece quebrado.
5. **Turnos do streaming nunca são persistidos (média).** `stream.ts` e `audio-stream.ts` não importam o store nem chamam `addTurn`; a coluna `sessions.storeTranscript` existe no schema e é aceita no `createSession`, mas nenhum código a lê. O histórico do banco só recebe turnos se o cliente chamar `POST /sessions/:id/turns` explicitamente.
6. **Corrida áudio × `configure` no StreamingStudio (média).** `apps/web/src/streaming.tsx`: o worklet envia áudio assim que o socket abre, mas o `configure` também é enviado no `onopen` — se um frame de áudio chegar antes do `configure`, `audio-stream.ts` responde `AUDIO_NOT_READY` fatal e derruba a sessão.
7. **Perda silenciosa de segmentos no `live-turns.ts` (média).** Traduções concorrentes limitadas a 6 e respostas a 1; `pendingTranslation`/`pendingAnswer` guardam um único job — os demais finais que chegarem enquanto há um pendente são sobrescritos e descartados sem erro nem métrica. `DeepgramSttProvider.sendAudio` também descarta áudio silenciosamente quando desconectado.
8. **`DEEPGRAM_DIARIZE` é configuração morta (baixa).** Documentada em `.env.example` e `docs/DEPLOY.md`, mas `audio-stream.ts` e `deepgram-stt.ts` fixam `diarize: 'true'` e nunca leem a variável.
9. **`VITE_API_URL` vazio em produção (média).** Com o valor vazio, o navegador chama `http://<host>:3001` direto, furando o proxy nginx e exigindo a porta 3001 acessível.
10. **Desktop escolhe a fonte sozinho (baixa).** `main.cjs`: `setDisplayMediaRequestHandler` sempre retorna `sources[0]`, sem escolha do usuário.
11. **Migração do `migrate` one-shot:** `docker-compose.prod.yml` roda `node apps/api/dist/db/migrate.js`, mas `migrate.ts` lê SQL relativo ao arquivo compilado — depende do layout do `dist`; e o serviço `migrate` roda depois do `up` no guia (a API pode subir antes das migrations).
12. **Inconsistência de idioma:** `streamMessageIn` aceita `target_lang` só `pt-BR|en|es`, mas `audio-stream.ts` aceita `zh-CN` e a landing anuncia chinês; o `Lang` compartilhado não inclui `zh-CN`.

## 7. Riscos de segurança

- **CRÍTICO — `apps/api/data/local.json` público e rastreado.** O arquivo existe no disco, não está no `.gitignore` (só `.env` está) e está commitado desde um commit antigo — público no GitHub — contendo registros de usuário com hash bcrypt de senha. Não reproduzo nenhum valor. Ação: trocar a senha, remover o arquivo do repo e ignorar `data/`.
- **Refresh token em `localStorage` anula o HttpOnly (alta).** `platform.ts` emite o refresh em cookie HttpOnly e no corpo da resposta; `apps/web/src/api.ts` guarda `interviewia-refresh` em `localStorage` e o usa no refresh. Qualquer XSS lê o refresh (7 dias). Correção: usar só o cookie (com `credentials: 'include'`) e parar de devolver/guardar o refresh no corpo/storage.
- **Sem rate limiting (alta).** Nenhum rate limit em `/api/v1/auth/register|login|refresh`, `/v1/session`, `/v1/ws-ticket`, `/v1/audio-ticket`. `stream.ts` limita 5 conexões por "cliente", mas a chave é `X-Forwarded-For` lido cru (sem `trustProxy` no Fastify).
- **Consumo de cota sem autenticação (média).** As rotas de streaming exigem ticket/Bearer, mas não há enforcement de plano nem registro de minutos — um usuário free autenticado pode consumir STT/LLM ilimitado (custo por conta do operador). O ticket de áudio não verifica consentimento nem plano.
- **Segredos no log / URL (baixa-média).** Tickets via query string (`/v1/stream?token=...`) podem parar em logs de acesso/proxy. `billing.ts` devolve até 300 chars do corpo de erro da Stripe. O log Fastify não tem redaction configurada.
- **Validação de entrada incompleta (baixa-média).** `POST /api/v1/sessions` aceita `...(req.body || {})` arbitrário. `z.object(...).parse` sem `try/catch` em várias rotas REST — erro de validação vira 500 em vez de 400. `helmet` com `contentSecurityPolicy: false`; CORS sem `credentials`.
- **WebSocket sem verificação de origem.** `registerStream`/`registerAudioStream` não verificam `Origin`.
- **Dados de terceiros sem consentimento do terceiro.** A extensão captura áudio da aba (o interlocutor) com consentimento só do usuário da conta; `docs/PRIVACY.md` transfere a responsabilidade ao usuário, sem aviso no produto nem registro.
- **CI com segredo fraco documentado.** O `ci.yml` local usa `JWT_SECRET` de teste e Postgres `interviewia/interviewia` no runner — descartáveis e só no CI.
- **E-mail de segurança fictício.** `SECURITY.md` indica `security@interviewia.local` — domínio inexistente.

## 8. Vulnerabilidades de áudio/captura

- Captura sem consentimento verificado no servidor: o gate é só UI local (extensão) ou inexistente (console web).
- Áudio bruto não é persistido por padrão (correto) — mas transcrições/traduções de sessões ao vivo também não são persistidas nem quando o usuário quer.
- A extensão conecta a fonte de áudio ao `contexto.destination` — o áudio da aba toca nos alto-falantes durante a captura, sem aviso explícito.
- `getDisplayMedia({video:true})` no console pede compartilhamento de tela/vídeo quando só o áudio é necessário.
- Sem indicador de "quem está sendo gravado" e sem DPO/canal de titular (PRIVACY §8).

## 9. Gaps código × README (e código × docs)

| Afirmação | Realidade |
|---|---|
| README: "167 testes passando" | Não verificado; CI da main está vermelho |
| README: "Fases 1–4 concluídas e verificadas" | Código existe localmente; mas o `ci.yml` novo e parte do que foi verificado não estão na main remota |
| README: "Diarização — com Deepgram, cada turno registra quem falou" | Só com chave; `DEEPGRAM_DIARIZE` não é lido |
| README: "Leitura em voz alta — TTS do navegador" | Correto, mas não é TTS próprio nem tradução vocal |
| README: "RAG vetorial com embeddings" | Só com `EMBEDDINGS_API_URL`; sem ele, keyword. Comentário de `rag.ts` diz o oposto (desatualizado) |
| README: "Planos e cobrança — limites de uso" | Limites existem como endpoint; não são aplicados em sessão/áudio/documentos |
| README: "Consentimento registrado e revogável" | Registro existe; gate de captura não existe (PRIVACY §8 admite) |
| README: "Extensão MV3 funcional" | Funcional em partes, mas o fluxo `/v1/stream` está quebrado por falta de Bearer; `capabilities` diz `extension: 'scaffold'` |
| README: "Nada de áudio ou transcrição é persistido por padrão" | Verdadeiro, mas omite que nem opt-in de persistência funciona p/ turnos ao vivo |
| `docs/ARCHITECTURE.md` (v0.4, "Fase 1 aplicada") | Desatualizado: diz "Ainda não implementado: Deepgram audio streaming, speaker diarization, Stripe real, LGPD completa" |
| `.env.example` / `DEPLOY.md`: `EMBEDDINGS_PROVIDER=noop` | Obsoleto: o provider é resolvido por `EMBEDDINGS_API_URL`, não por `EMBEDDINGS_PROVIDER` |
| `docs/TESTING.md` §7 | "No webhook fulfillment is implemented" — desatualizado (webhook existe desde a Fase 4); "Browser live mode is text-based" — desatualizado (há `/v1/audio-stream` PCM) |
| `docs/DEV-PLAN.md` vs `docs/PLAN.md` vs `V07/V08/V09` | Proliferação de planos históricos conflitantes; nenhum é o plano canônico atual |
| README: imagens `docs/images/*` | Existem no disco local; ausentes na main remota (404) |

## 10. Cobertura de testes (só pelos arquivos — sem execução)

- **API (10 arquivos):** `stream`, `audio-stream` (reconexão, buffer, limites), `pipeline`, `live-turns`, `rag`, `store`, `sessions`, `document-chunks`, `billing`, `lgpd`. Cobrem bem os caminhos felizes e vários erros.
- **Providers (7 arquivos):** Deepgram, Anthropic, Whisper, Fake STT/tradução, factory, embeddings.
- **Shared (1 arquivo):** schemas Zod da extensão/WS.
- **Faltas:** zero testes p/ `apps/web`, `apps/landing`, extensão (fluxo real de captura/offscreen), desktop, e2e de navegador, carga/concorrência, segurança (auth bypass, quota bypass, XSS), falha de provedor em produção, cancelamento/limpeza de dados em streaming, latência p50/p95, ruído/sotaque, TTS/resumo/eventos (não existem). Não há teste que prove o enforcement de plano no fluxo real nem o gate de consentimento (não existe).

## 11. Plano técnico detalhado — Fases 2–12 (ordenado)

**Pré-requisito transversal:** obter a confirmação explícita do usuário p/ rodar/mexer no código da main `35c0aa8`; reconciliar local × remoto; corrigir o CI (CodeQL v3→v4 ou remover CodeQL; subir `ci.yml` novo via git do usuário ou permissão de Workflows); reproduzir e corrigir a falha `billing.test.ts:273`; remover `apps/api/data/local.json` do repo + trocar a senha; parar de devolver/guardar refresh em `localStorage`.

- **Fase 2 — Confiabilidade/áudio:** corrigir `offscreen.ts` (enviar Bearer p/ `/v1/session`); corrigir a corrida `configure`×áudio no `StreamingStudio`; unificar `StreamingStudio` e `AudioSession`; backpressure real com métrica de perda; buffer de reconexão no `/v1/stream`; idle/encerramento automático; instrumentação por turno + p50/p95/p99, relatório exportável por sessão; testes com áudio sintético.
- **Fase 3 — Tradução/diarização/respostas:** endpointing + fusão de segmentos; remoção configurável de fillers; glossário por perfil + proteção de nomes próprios; detecção de idioma; ampliar `Lang` (incl. `zh-CN`, `es-LATAM`); diarização com rótulos estáveis + confiança visível; modos `subtitle` e `review`; nível de cautela configurável; citar a fonte do chunk na resposta (hoje `sources: []` fixo); testes com acentos, ruído, interrupções, nomes, "Tell me about yourself", perguntas sem cobertura.
- **Fase 4 — TTS:** módulo `packages/providers/src/tts/*` com interface `TtsProvider` (voz/idioma/velocidade/tom, streaming, segmentação por frase, interrupção, volume, consentimento explícito, desativado por padrão, métrica de latência); provedores plugáveis; separar "ler sugestão" de "traduzir em voz" e preview. Não introduzir microfone virtual aqui.
- **Fase 5 — Desktop real:** reescrever `apps/desktop` (Electron com preload/IPC seguro, `contextIsolation`): janela de sessão, escolha de dispositivo in/out, overlay, atalhos globais, captura de microfone e — onde suportado — áudio do sistema; scripts `dev/typecheck/test/build/package/smoke-test`; empacotamento + assinatura documentada; auto-update só com canal seguro. Critério: teste manual documentado em Windows, macOS e Linux.
- **Fase 6 — Microfone virtual:** só após Fases 4–5; pesquisar por OS (Windows: driver virtual; macOS: BlackHole/loopback; Linux: PulseAudio/PipeWire `null-sink`); dispositivo opcional com on/off explícito, aviso de latência e de informar participantes; se inviável, registrar em `docs/INTEGRATIONS.md`.
- **Fase 7 — Meet/Zoom/Teams:** extensão: detecção de plataforma, estado da reunião, overlay de legendas, painel lateral, página de diagnóstico, tratamento p/ mute/sem tab-audio/troca de tela; desktop/navegador conforme APIs oficiais; nada de "integração nativa" sem API oficial; matriz real de suporte preenchida só com testes reais.
- **Fase 8 — Resumo/notas:** módulo de resumo (LLM com transcript + falantes + timestamps), perfis de reunião, export Markdown/TXT/JSON, granularidade privado/compartilhável/exportável, política de retenção explícita; depende de persistência de turnos funcionar.
- **Fase 9 — Eventos/escala:** salas, papéis, legendas por idioma, Q&A, ingestão separada do gateway, Redis de fato, hubs escaláveis, rate limit por organizador/ouvinte, métricas por sala, failover; documentar copiloto × reunião × evento.
- **Fase 10 — Observabilidade/segurança:** correlation ID, métricas p50/p95/p99 por provedor, consumo de tokens/minutos, dashboard interno, logs estruturados com redaction, alertas, circuit breakers, retries, rate limits por usuário/IP, rotação de credenciais, correção do refresh-em-localStorage, verificação de `Origin` no WS.
- **Fase 11 — Produto/produção:** enforcement real de plano + registro de minutos; webhooks Stripe idempotentes; ledger de uso; DPO/DPA/subprocessadores; termos; CI verde na main; Docker build validado; TLS; backup/restore; staging; rollback; DR.
- **Fase 12 — Testes/aceite:** unitários + integração + WS + reconexão + áudio sintético + browser + extensão + desktop + ruído/sotaque + latência + billing + LGPD + concorrência + falha de provedor + cancelamento + limpeza + segurança; gates de aceite verificados um a um com evidência.

**Ordem recomendada:** pré-requisitos → Fase 2 → Fase 3 → Fase 10 parcial (segurança) → Fase 4 → Fase 8 → Fase 5 → Fase 6 → Fase 7 → Fase 9 → Fase 11 → Fase 12. Não prometer paridade com DeepL Voice/JotMe/Wordly/Maestra sem as chaves, o hardware e as integrações oficiais acima.

## 12. O que NÃO foi verificado (honestidade)

- Resultados de `typecheck`, `lint`, `test` e `build` — não verificados; o "167 testes" é afirmação do README/relatos da Fase 4, não desta auditoria.
- Cobertura de testes (não há relatório de coverage no repo).
- Comportamento real com chaves (Deepgram/Anthropic/Stripe), Docker build, VPS/TLS, extensão em Chrome real, desktop em qualquer OS, áudio real.
- Conteúdo exato da main remota `35c0aa8` (o `ci.yml` antigo e a falha de CI vêm de e-mails/apuração prévia, não de leitura direta do remoto nesta auditoria); o `ci.yml` lido aqui é a cópia local.
- Conteúdo de `apps/api/data/local.json` — não lido (contém hash de senha; só confirmada a existência do arquivo e seu rastreamento).
