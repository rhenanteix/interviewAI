# InterviewIA — Copiloto de Entrevista ao Vivo

**Sua voz. Todas as fronteiras.**

O InterviewIA é um copiloto multilíngue em tempo real para entrevistas, reuniões e calls: ele **ouve o interlocutor, traduz ao vivo para o seu idioma e sugere uma resposta curta no idioma dele**, sempre com base no seu currículo e no contexto da vaga.

[![Licença: MIT](https://img.shields.io/badge/Licen%C3%A7a-MIT-green.svg)](LICENSE)
[![Status: 0.1.x](https://img.shields.io/badge/Status-0.1.x%20em%20desenvolvimento-yellow.svg)](docs/DEV-PLAN.md)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-blue.svg)](https://www.typescriptlang.org/)
[![Testes: 257 passando](https://img.shields.io/badge/Testes-257%20passando-brightgreen.svg)](docs/DEV-PLAN.md)


![Landing do InterviewIA (novo visual)](docs/images/hero-redesign.png)

> **Status:** desenvolvimento inicial (`0.1.x`). Não é um SaaS de produção. As **Fases 1–4 estão concluídas e verificadas** — banco com pgvector, provedores reais prontos, RAG, cobrança (mock), LGPD, deploy e CI — com **257 testes passando** (API 139, landing 9, web 10, providers 73, shared 7, ui 19). O **piloto controlado EN→PT-BR** (consentimento, métricas por turno, cautela e limites de plano) está implementado e coberto por testes automatizados — ver abaixo. Áudio real e cobrança real dependem de chaves de provedor (veja abaixo). Landing e console foram redesenhados em 2026-12-04 (ver [Redesign](#redesign--novo-visual-2026-12-04)).


---

## O que é

Você está numa entrevista em inglês ou espanhol e precisa responder bem, na hora, no idioma do entrevistador. O InterviewIA faz esse trabalho pesado:

1. **Ouve** — captura o áudio do microfone ou da aba da reunião (via console web ou extensão do Chrome).
2. **Traduz** — transcreve (Deepgram ou Whisper local) e traduz ao vivo para o seu idioma.
3. **Sugere** — gera uma resposta curta no idioma do interlocutor, fundamentada no seu CV e no contexto da vaga — sem inventar experiência que você não tem.

Tudo com consentimento explícito para captar áudio, e **nada de áudio ou transcrição é persistido por padrão**.

---

## Demonstração

As imagens abaixo são **capturas reais** do produto rodando localmente em modo demo (sem chaves) — por isso as respostas trazem o prefixo `[DEMO]`.

### Sessão ao vivo: pergunta em inglês, tradução e sugestão em português

![Sessão ao vivo no console redesenhado: transcrição, tradução e sugestão de resposta](docs/images/live-redesign.png)

*Console web redesenhado, visão “Ao vivo”: transcrição, tradução e sugestão em 3 cards, com o selo “IA demonstrativa ou não configurada” do modo demo. Nesta captura não há fala — os painéis aguardam o primeiro turno.*

### Console: dashboard com plano e uso do mês

![Dashboard do console redesenhado](docs/images/console-redesign.png)

*Dashboard do console redesenhado: plano atual (Free), uso do mês (sessões, minutos de áudio, documentos e agentes) com os limites do plano, últimas sessões e “Como funciona” em 3 passos — com login real e API em modo demo.*

### Extensão do Chrome: legendas ao lado da reunião

<img src="docs/images/extension.png" alt="Painel lateral da extensão do Chrome" width="420">

*Painel lateral da extensão (MV3): captura o áudio da aba, mostra a legenda original, a tradução ao vivo e a sugestão de resposta — com consentimento obrigatório no primeiro uso e botão “Apagar dados locais”. A captura acima é do visual anterior; o painel foi realinhado aos tokens do design system no redesign (cores, fonte e raios), sem mudar o fluxo.*

---

## Redesign — novo visual (2026-12-04)

Landing e console foram reconstruídos sobre um design system próprio
(`packages/ui`: tokens, `Button`, `Card`, `Badge`, `Field`, componentes
de formulário) — tema claro por padrão, com superfícies escuras onde
faz sentido (sidebar do console, login, demo do hero). A extensão
Chrome ganhou o mesmo alinhamento visual mínimo (cores, fonte Inter e
raios dos tokens escuros). **Nada de backend mudou**: contratos de API,
modo demo sem chaves, consentimento LGPD, limites de plano e o fluxo do
piloto EN→PT-BR continuam os mesmos. Detalhes, decisões e pendências em
[`docs/REDESIGN.md`](docs/REDESIGN.md).

O que mudou, em resumo:

- **Landing** — hero claro com a demonstração EN→PT-BR refeita (4 passos
  que avançam sozinhos, com reproduzir/pausar), seções de recursos,
  como funciona, planos, LGPD e FAQ; o copy não promete mais
  integrações com Meet/Zoom/Teams nem microfone virtual.
- **Console** — Dashboard como tela inicial (plano, uso do mês com
  alerta a partir de 80%, últimas sessões, início da sessão ao vivo em
  1 clique), sessão ao vivo em 3 cards com métricas p50/p95, tela de
  Plano e Privacidade (consentimento LGPD + plano/uso) e erro 402 com
  a mensagem do backend.
- **Extensão** — painel lateral e opções com as cores do tema escuro do
  design system; fluxo intacto (consentimento via API, Bearer no
  offscreen, captura/reconexão).

### Rodar landing + console em demo

```bash
npm install
cp .env.example .env   # preencha JWT_SECRET (mínimo de 32 caracteres)
npm run dev            # API :3001, console :5174, landing :5173
```

Sem nenhuma chave, tudo roda em **modo demo**: a landing está em
http://localhost:5173 e o console em http://localhost:5173/app/
(ou direto em http://localhost:5174/app/). Crie uma conta no console
(login/registro), aceite o consentimento de captura e inicie uma
sessão ao vivo — transcrição, tradução e sugestão são simuladas e
trazem o prefixo `[DEMO]`. Para ver só os frontends construídos
(sem `npm run dev`):

```bash
npm run build
npx vite preview --port 5173 --strictPort   # em apps/landing
npx vite preview --port 5174 --strictPort   # em apps/web (base /app/)
```

com a API rodando em demo (`DATA_FILE` temporário + `JWT_SECRET`
descartável bastam; veja `docs/REDESIGN.md` §6 para o passo a passo
usado nas capturas).

## Principais recursos

- **Tradução em tempo real** — português, inglês e espanhol (e chinês no streaming de áudio); landing e console em 4 idiomas.
- **Copiloto contextual (RAG)** — envie seu CV (TXT, PDF ou DOCX); o conteúdo é dividido em chunks e usado para fundamentar as respostas. Com embeddings configurados, busca vetorial em pgvector; sem eles, busca por palavra-chave.
- **Diarização** — com Deepgram, cada turno registra quem falou (`Pessoa 1`, `Pessoa 2`…) e a confiança da transcrição.
- **Perfis e contexto** — vários perfis (ex.: uma vaga por perfil), com idioma-alvo e tom (neutro, formal, amigável, conciso, confiante).
- **Histórico de sessões** — busca por texto, detalhe com turnos, encerramento e exportação em JSON ou TXT.
- **Extensão do Chrome (MV3)** — captura de áudio da aba, indicador de captura, sugestão com latência e botão de copiar, consentimento obrigatório.
- **Leitura em voz alta** — a sugestão pode ser lida pelas vozes do navegador (não cria microfone virtual).
- **Auth endurecida** — JWT com access de 15 min e refresh com rotação em cookie HttpOnly; revogação no logout e na exclusão da conta.
- **LGPD** — consentimento de áudio registrado e revogável, exportação completa dos seus dados e exclusão total da conta.
- **Planos e cobrança** — free, pro e teams, com limites de uso e checkout Stripe (mock sem chave, real com chave).

### O que ainda não existe

- **Microfone virtual** — não implementado (o áudio vai para a API, não para um dispositivo virtual).
- **App desktop completo** — só um scaffold; o produto hoje é web + extensão.
- **TTS próprio** — só a leitura da sugestão com as vozes do navegador.

## Piloto controlado EN→PT-BR

Escopo do piloto: entrevista em inglês, transcrição em EN, tradução para
PT-BR e sugestão curta de resposta em EN, baseada no CV/contexto do
candidato. O roteiro completo (automatizado + manual) está em
[`docs/PILOT_CHECKLIST.md`](docs/PILOT_CHECKLIST.md).

- **Consentimento obrigatório e verificado na API** — sem aceite válido da
  política atual de captura de áudio (`POST /api/v1/consent/audio`), a API
  não cria sessão (`POST /v1/session` → 403), não emite ticket
  (`POST /v1/audio-ticket` → 403) e recusa a conexão WebSocket (1008).
  Revogar o consentimento encerra a sessão ativa (`CONSENT_REVOKED`).
- **Modo demo claramente identificado** — sem `DEEPGRAM_API_KEY` /
  `ANTHROPIC_API_KEY`, `/health` responde `mode: demo` e
  `providers.demo: true`; transcrição/tradução/sugestão são simuladas e as
  respostas trazem o prefixo `[DEMO]`. As latências do modo demo são
  simuladas e **não** valem como reais.
- **Métricas por turno** — STT, tradução, resposta e total por turno, com
  p50/p95, falhas, reconexões e áudio perdido, no evento `session_metrics`
  (sem transcrição, tradução ou áudio no relatório).
- **Níveis de cautela** — `strict` (padrão), `balanced` e `loose`: sem
  fonte no perfil/documento, a sugestão diz que a informação não está no
  perfil (`verified: false`, `sources: []`), em vez de inventar.
- **Limites de plano aplicados** — sessões/mês, minutos de áudio/mês e
  documentos são validados antes de criar a sessão, emitir o ticket de
  áudio e aceitar a conexão WebSocket; sem saldo, a API responde
  `402 PLAN_LIMIT_EXCEEDED`. Os minutos de áudio são medidos dos bytes
  de áudio de fato recebidos (minuto iniciado conta como consumido) e
  `GET /api/v1/usage` devolve os números reais.
- **O que NÃO funciona ainda no piloto** — áudio real de ponta a ponta com
  chaves (Deepgram/Anthropic) não foi verificado; a extensão não foi
  testada num Chrome real; não há HTTPS/TLS em produção validado; a
  latência de STT por turno não é medida no `/v1/audio-stream` (o
  Deepgram não expõe o instante por utterance). Esses itens continuam
  manuais no checklist do piloto.

---

## Quickstart — 3 comandos

```bash
npm install
cp .env.example .env   # preencha JWT_SECRET (mínimo de 32 caracteres)
npm run dev
```

Abra:

| O quê | Onde |
|---|---|
| Landing pública | http://localhost:5173 |
| Console (streaming, ao vivo, histórico, perfis) | http://localhost:5173/app/ |
| API | http://localhost:3001 |
| Swagger da API | http://localhost:3001/docs |

Sem nenhuma chave, tudo roda em **modo demo**: transcrição e tradução simuladas (dicionário pt/en/es), sugestão demo e RAG por palavra-chave. É o jeito mais rápido de ver o produto funcionando.

### Com banco de dados (opcional)

Sem `DATABASE_URL`, a API usa um JSON local (`DATA_FILE`). Com Postgres, os mesmos dados vão para o banco (Drizzle + pgvector) — e se o Postgres cair, a API volta sozinha para o JSON e avisa no log:

```bash
docker compose up -d postgres redis
DATABASE_URL=postgres://copilot:copilot@localhost:5432/copilot npm run db:migrate -w @interviewia/api
DATABASE_URL=postgres://copilot:copilot@localhost:5432/copilot npm run dev
```

`/health` e `/ready` informam `storage: 'json' | 'postgres'` e quais provedores estão ativos.

### Carregar a extensão do Chrome

1. `npm run build --workspace @interviewia/extension` (gera `apps/extension/dist`)
2. Abra `chrome://extensions/` e ative o **Modo do desenvolvedor**
3. Clique em **Carregar sem compactação** e selecione `apps/extension/dist`
4. Abra o painel lateral ao lado de uma aba com áudio/vídeo e aceite o consentimento

---

## Provedores e chaves

Todas as chaves vão no `.env` (veja `.env.example`) — **nunca** em código nem em commit. Sem chave, o recurso correspondente roda em modo demo; com chave, liga sozinho, sem mudar código.

| Provedor | Variável | O que habilita |
|---|---|---|
| Deepgram (STT) | `DEEPGRAM_API_KEY` | Transcrição real em streaming, modelo `nova-3`, diarização (`DEEPGRAM_DIARIZE=true`) |
| Whisper local | `WHISPER_URL` | STT local via whisper.cpp (`http://localhost:8080/inference`) |
| Anthropic (LLM) | `ANTHROPIC_API_KEY` | Tradução e sugestão de resposta reais (modelo `ANTHROPIC_MODEL`) |
| Embeddings | `EMBEDDINGS_API_URL` (+ `EMBEDDINGS_API_KEY` opcional) | Embeddings reais (1536 dims) no upload de documentos; busca vetorial no RAG |

**Sem chave, funciona:** modo demo completo — STT fake, tradução demo, sugestão demo (evento `answer` do `/v1/stream`, exibida no console e na extensão), RAG por palavra-chave e diarização mock.

**Só com chave:** STT real (Deepgram/Whisper), tradução real (Anthropic), diarização real (falante + confiança por turno) e embeddings reais.

`GET /api/v1/capabilities` mostra o estado atual de cada provedor.

---

## Planos

| Plano | Sessões/mês | Áudio/mês | Documentos | Agentes | Preço |
|---|---:|---:|---:|---:|---:|
| **free** | 5 | 30 min | 3 | 1 | Grátis |
| **pro** | 100 | 600 min | 50 | 5 | R$ 49/mês |
| **teams** | 1000 | 5000 min | 500 | 25 | R$ 149/mês |

Sem `STRIPE_SECRET_KEY`, o checkout responde em modo mock e **nenhuma cobrança real acontece**. Com a chave e os price IDs (`STRIPE_PRICE_PRO`, `STRIPE_PRICE_TEAMS`), cria uma Checkout Session real. O webhook verifica a assinatura HMAC SHA-256 com `STRIPE_WEBHOOK_SECRET`. Consulte `GET /api/v1/billing/plans`, `/billing/subscription` e `/billing/usage` — e `POST /api/v1/billing/usage/check`, que retorna `402 PLAN_LIMIT_EXCEEDED` quando o plano estoura.

Os limites não são só consulta: são **aplicados** antes de criar sessão
(`POST /api/v1/sessions`, `POST /v1/session`), antes de emitir o ticket
de áudio (`POST /v1/audio-ticket`) e na aceitação das conexões
WebSocket (`/v1/stream`, `/v1/audio-stream`) — sem saldo, `402
PLAN_LIMIT_EXCEEDED` com `plan`, `kind`, `limit` e `used`. O upload de
documentos também é bloqueado quando o limite do plano é atingido (o
plano free permite 3 documentos). Só a assinatura `active`/`trialing`
vale como plano pago: `pending`, `past_due` e `canceled` voltam ao free.

---

## Privacidade e LGPD

- **Consentimento de áudio** registrado com timestamp, escopo e versão da política (`POST /api/v1/consent/audio`), revogável (`POST /api/v1/consent/:id/revoke`).
- **Exportação completa** (`GET /api/v1/export`): perfis, documentos, sessões, consentimentos, assinatura e uso.
- **Exclusão total** (`DELETE /api/v1/me`): apaga conta, chunks, tokens, consentimentos e assinatura.
- **Nada é persistido por padrão**: áudio e transcrições não são gravados em disco. Na extensão, “Apagar dados locais” limpa o que ficou no navegador.
- Sem chaves de provedor, nenhum áudio sai da sua máquina (modo demo local).

Detalhes de retenção e direitos do titular em [`docs/PRIVACY.md`](docs/PRIVACY.md). Conformidade parcial: ainda faltam DPO, registro das operações de tratamento e contratos com suboperadores — ver a seção 8 do documento. Antes de expor a API publicamente, leia [`SECURITY.md`](SECURITY.md).

---

## Arquitetura

```
Navegador (React/Vite) ──► Landing pública
        │                    Console web (/app/)
        │ HTTP / WebSocket
        ▼
Fastify API (localhost:3001)
   ├─ /api/v1/*          → REST (auth, perfis, documentos, sessões, billing, LGPD)
   ├─ /v1/realtime       → WebSocket (texto: ouvir → traduzir → sugerir)
   ├─ /v1/audio-stream   → WebSocket (PCM16 → Deepgram STT)
   └─ /docs              → Swagger UI
        │
        ├─ Anthropic (LLM: tradução + sugestão)
        ├─ Deepgram (STT em streaming) / Whisper local
        ├─ PostgreSQL/pgvector (Drizzle) + fallback JSON
        └─ Redis (cache/filas)
```

Extensão Chrome MV3: side panel → service worker (`tabCapture`) → offscreen document → AudioWorklet PCM16 16 kHz mono → WebSocket da API.

Detalhes em [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

---

## Status das Fases 1–4

| Componente | Status |
|---|---|
| API Fastify + WebSocket | ✅ Funcional (demo sem chaves) |
| STT Deepgram / Whisper local | ⚠️ Requer chave / container |
| Tradução e sugestão (Anthropic) | ⚠️ Requer chave |
| RAG (chunks + keyword, vetorial com embeddings) | ✅ |
| Sugestão de resposta na extensão | ✅ |
| Histórico, perfis e documentos | ✅ |
| Diarização (falante/confiança por turno) | ⚠️ Real com Deepgram; mock sem chave |
| Auth JWT + refresh com rotação | ✅ |
| Persistência PostgreSQL/pgvector | ✅ (fallback automático para JSON) |
| Cobrança Stripe (mock / real) | ⚠️ Mock sem chave; limites de plano aplicados nas rotas (402) |
| Consentimento, exportação e exclusão (LGPD) | ✅ (gate verificado na API; revogação encerra a sessão) |
| Piloto EN→PT-BR (métricas por turno, cautela, limites) | ✅ Testes automatizados; áudio real e Chrome real manuais (ver `docs/PILOT_CHECKLIST.md`) |
| Microfone virtual | ❌ Não implementado |
| App desktop | ⚠️ Só scaffold |

O plano completo, com o que foi verificado em cada fase, está em [`docs/DEV-PLAN.md`](docs/DEV-PLAN.md).

---

## Deploy

Produção com Docker Compose (API + web + Postgres + Redis), passo a passo em [`docs/DEPLOY.md`](docs/DEPLOY.md):

```bash
cp .env.example .env   # preencha JWT_SECRET e POSTGRES_PASSWORD
docker compose -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml run --rm migrate
curl -s http://localhost/health
```

> Ainda não validados: `docker build` das imagens e um deploy real com TLS — estão previstos para o primeiro deploy acompanhado.

---

## Verificações

```bash
npm run typecheck
npm run lint
npm test        # 257 testes (api 139, landing 9, web 10, providers 73, shared 7, ui 19)

npm run build
```

---

## Licença

MIT — veja [`LICENSE`](LICENSE).
