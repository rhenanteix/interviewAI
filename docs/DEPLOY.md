# Deploy — InterviewIA

Guia de deploy de produção com Docker Compose. Desenvolvimento local
continua no README (Quickstart) e no `docker-compose.yml` de dev — este
guia usa **somente** o `docker-compose.prod.yml`.

> Status: o deploy por Compose está pronto para um único VPS/servidor.
> Não há pipeline de CD com push de imagens: o CI só faz o **build** das
> imagens (sem push). O build de imagem **não foi testado nesta máquina**
> (Docker indisponível aqui); foi validado no CI e, localmente, cada passo
> do build fora do Docker (ver "O que foi validado" no fim).

---

## 1. Pré-requisitos

- Um servidor Linux (ex.: VPS com 2 vCPU / 4 GB RAM no mínimo) com:
  - Docker Engine 24+ e Docker Compose v2 (`docker compose version`).
  - Portas 80 (e 443, se usar TLS) abertas. A porta 3001 fica restrita a
    `127.0.0.1` — não a exponha na internet.
- (Opcional, recomendado) Um domínio apontando para o servidor, ex.:
  `app.exemplo.com`.
- Git e Node 22 **só** se for rodar algo fora do Docker (não é necessário
  para o deploy por Compose).

## 2. Variáveis de ambiente

Copie o exemplo e preencha **antes** de subir qualquer coisa. O `.env`
nunca é commitado (está no `.gitignore`) e nunca entra na imagem Docker
(o `.dockerignore` o exclui do contexto de build).

```bash
cp .env.example .env
nano .env
```

| Variável | Obrigatória | Padrão | Para que serve |
|---|---|---|---|
| `JWT_SECRET` | **Sim** | — | Assinatura dos JWTs. Mínimo de 32 caracteres. Gere com `openssl rand -base64 32`. Sem ela a API nem sobe. |
| `POSTGRES_USER` | Não | `interviewia` | Usuário do Postgres de produção. |
| `POSTGRES_PASSWORD` | **Sim** | — | Senha do Postgres. Use só letras/números (a senha vai dentro da `DATABASE_URL`). O Compose falha cedo se estiver ausente. |
| `POSTGRES_DB` | Não | `interviewia` | Nome do banco. |
| `DATABASE_URL` | Não | montada pelo Compose | Montada automaticamente a partir das três acima. Só defina manualmente se o Postgres estiver fora do Compose. |
| `API_PORT` | Não | `3001` | Porta interna da API (e porta publicada em `127.0.0.1` para depuração). |
| `WEB_PORT` | Não | `80` | Porta pública do nginx (landing + console + proxy da API). |
| `CORS_ORIGINS` | **Sim em produção** | `http://localhost:5173,http://localhost:5174` | Origens permitidas. Ajuste para a origem pública, ex.: `https://app.exemplo.com`. |
| `PUBLIC_URL` | Não | `http://localhost:5173` | URL pública usada pelo Stripe (sucesso/cancelamento do checkout). |
| `VITE_API_URL` | Não | vazio | Origem da API embutida no bundle do web **em build time**. Vazio = o web usa `http://<host>:3001`. Com domínio próprio, defina `https://app.exemplo.com` e reconstrua a imagem (ver seção 6). |
| `IMAGE_TAG` | Não | `latest` | Tag das imagens `interviewia-api` / `interviewia-web`. |
| `NODE_ENV` | Não | `production` (no Compose) | Em `production` o cookie de refresh passa a ter `Secure`. |
| `DATA_FILE` | Não | `./data/local.json` | Arquivo JSON local — só é usado se o Postgres falhar. Em produção o storage é o Postgres. |
| `DEEPGRAM_API_KEY` | Não | — | STT real. Sem ela, o STT fica em modo demo (`fake`). |
| `DEEPGRAM_MODEL` | Não | `nova-3` | Modelo Deepgram. |
| `DEEPGRAM_DIARIZE` | Não | `true` | Diarização (speaker por turno) no Deepgram. |
| `STT_PROVIDER` | Não | automático | `deepgram` \| `whisper` \| `fake`. Automático: whisper se `WHISPER_URL`, deepgram se houver chave, senão demo. |
| `WHISPER_URL` | Não | — | STT local via whisper.cpp (ex.: `http://whisper:8080/inference`). O Compose de produção não sobe o whisper — suba-o à parte se precisar. |
| `ANTHROPIC_API_KEY` | Não | — | Tradução e sugestões reais. Sem ela, tradução demo. |
| `ANTHROPIC_MODEL` | Não | `claude-haiku-4-5-20251001` | Modelo Anthropic. |
| `TRANSLATION_PROVIDER` | Não | automático | `anthropic` \| `demo`. |
| `EMBEDDINGS_PROVIDER` | Não | `noop` | Hoje só existe o `noop` — RAG vetorial pendente de chave (o RAG por keyword funciona sem chave). |
| `STRIPE_SECRET_KEY` | Não | — | Checkout real. Sem ela, a cobrança fica em modo mock. |

Gere os segredos assim (nunca reutilize o de dev nem commite o `.env`):

```bash
openssl rand -base64 32  # JWT_SECRET
openssl rand -base64 24  # POSTGRES_PASSWORD (use só letras/números)
```

## 3. Primeiro deploy

```bash
git clone <repo> interviewia && cd interviewia
cp .env.example .env
nano .env   # JWT_SECRET, POSTGRES_PASSWORD e CORS_ORIGINS no mínimo

docker compose -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml run --rm migrate
```

O `migrate` aplica `apps/api/drizzle/*.sql` (idempotente — pode rodar de
novo sem duplicar nada). Sem ele, a API sobe mas o storage cai para JSON
e as tabelas não existem.

## 4. Verificar se subiu

```bash
docker compose -f docker-compose.prod.yml ps
docker compose -f docker-compose.prod.yml logs -f api

curl -s http://localhost/health
# {"status":"ok","mode":"demo","storage":"postgres",...}

curl -s http://localhost/ready
# {"ready":true,"mode":"demo","storage":"postgres",...}
```

- `/health`: liveness — responde 200 sempre que o processo está no ar.
  `storage` mostra `postgres` (produção) ou `json` (fallback — sinal de
  que o banco não está acessível; veja os logs da API).
- `/ready`: readiness — 200 só com `JWT_SECRET` válido; 503 caso contrário.
  O nginx (`web`) só é considerado saudável depois da API saudável.
- No navegador: `http://<servidor>/` (landing) e `http://<servidor>/app/`
  (console). O Swagger fica em `http://<servidor>/docs`.

Se algo falhar, veja "Solução de problemas" na seção 9.

## 5. Atualizar (deploy de uma nova versão)

```bash
git pull
docker compose -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml run --rm migrate
curl -s http://localhost/ready
```

O Compose recria só os serviços cuja imagem mudou. As migrations rodam
antes de expor a nova versão? Não — na ordem acima elas rodam depois do
`up`, mas são idempotentes e aditivas; para mudanças destrutivas de schema,
rode o `migrate` com a API antiga ainda no ar, confira, e só então suba a
nova imagem.

## 6. Domínio próprio e TLS

Sem domínio, o web usa `http://<host>:3001` como origem da API (fallback
do código), então a porta 3001 precisa estar acessível ao navegador. Com
domínio, o ideal é mesma origem via proxy do nginx:

1. Aponte o DNS (`app.exemplo.com`) para o servidor.
2. No `.env`, defina:
   - `VITE_API_URL=https://app.exemplo.com`
   - `CORS_ORIGINS=https://app.exemplo.com`
   - `PUBLIC_URL=https://app.exemplo.com`
3. Reconstrua a imagem do web (o valor fica embutido no bundle):
   `docker compose -f docker-compose.prod.yml up -d --build web`
4. TLS: coloque um reverse proxy com HTTPS na frente (Caddy, Traefik ou
   nginx do host) terminando o TLS e repassando para `http://127.0.0.1:80`.
   O Compose de produção não termina TLS sozinho. Com HTTPS ativo, o
   cookie de refresh passa a ter `Secure` (porque `NODE_ENV=production`) e
   o microfone do navegador passa a funcionar (navegadores exigem HTTPS
   ou localhost para `getUserMedia`).

## 7. Ligar provedores depois (sem rebuild da API)

Basta editar o `.env` e recriar **só a API** — as chaves são lidas no boot:

```bash
nano .env   # DEEPGRAM_API_KEY, ANTHROPIC_API_KEY e/ou STRIPE_SECRET_KEY
docker compose -f docker-compose.prod.yml up -d api
curl -s http://localhost/api/v1/capabilities
```

- **Deepgram**: com `DEEPGRAM_API_KEY`, o STT passa a ser real
  (`/v1/audio-stream`) e a diarização atribui `speaker`/`confidence`.
- **Anthropic**: com `ANTHROPIC_API_KEY`, tradução e sugestões passam a
  ser reais. `GET /api/v1/capabilities` mostra o estado efetivo.
- **Stripe**: com `STRIPE_SECRET_KEY` (e `PUBLIC_URL` com o domínio),
  o checkout passa a ser real. Sem a chave, a cobrança fica em mock.
  Os limites de plano (sessões, minutos de áudio, documentos) valem
  também em modo demo: sem saldo, a API responde `402
  PLAN_LIMIT_EXCEEDED` antes de criar a sessão ou emitir o ticket de
  áudio — o modo demo não é uso ilimitado.
- **Whisper local**: suba o whisper.cpp à parte (o Compose de dev tem o
  serviço com `profile: local`) e aponte `WHISPER_URL` para ele.

Confira o modo efetivo em `GET /health` (`mode: demo | anthropic`,
`providers`) — nunca exponha valores de chaves nos logs.

## 8. Rollback

As imagens anteriores continuam no host. Para voltar à versão anterior:

```bash
git log --oneline -5            # ache o commit anterior
git checkout <commit>           # ou: git revert <commit>
docker compose -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml run --rm migrate
curl -s http://localhost/ready
```

As migrations são aditivas e idempotentes, então o rollback do código
não desfaz o schema — o que é o comportamento seguro. Se uma migration
nova quebrou o banco, restaure o backup (seção 9) em vez de tentar
"desfazer" SQL na mão. E antes de qualquer deploy, faça o backup da
seção 9.

## 9. Backup e restore do Postgres

Backup (on-line, sem parar nada):

```bash
docker compose -f docker-compose.prod.yml exec -T postgres \
  pg_dump -U ${POSTGRES_USER:-interviewia} -d ${POSTGRES_DB:-interviewia} \
  > backup-$(date +%F).sql
```

Restore (derruba e recria o banco — faça com a API parada):

```bash
docker compose -f docker-compose.prod.yml stop api
docker compose -f docker-compose.prod.yml exec -T postgres \
  psql -U ${POSTGRES_USER:-interviewia} -d ${POSTGRES_DB:-interviewia} \
  < backup-YYYY-MM-DD.sql
docker compose -f docker-compose.prod.yml start api
```

Também vale copiar o volume `interviewia_pgdata` com o Postgres parado
(`docker compose -f docker-compose.prod.yml stop postgres` + backup do
diretório do volume). Automatize o `pg_dump` diário com um cron no host —
o Compose não agenda backup sozinho.

## 10. Solução de problemas

| Sintoma | O que checar |
|---|---|
| API reiniciando em loop | `docker compose -f docker-compose.prod.yml logs api` — falta `JWT_SECRET` ou inválido (< 32 chars)? O Zod no boot imprime o nome da variável. |
| `/health` mostra `storage: json` | O Postgres não está acessível: `docker compose -f docker-compose.prod.yml ps`, `logs postgres`, e confira `POSTGRES_PASSWORD` no `.env` (sem caracteres especiais). |
| `migrate` falha | Postgres saudável? (`ps aux` do Compose: `service_healthy`). Rode com `DATABASE_URL` manual apontando para o serviço e veja o erro — em geral é senha ou banco inexistente. |
| Web abre, mas login falha / "API indisponível" | `VITE_API_URL` embutido no bundle aponta para onde? Sem domínio, o navegador precisa alcançar `http://<host>:3001`. Com domínio, reconstrua o web com `VITE_API_URL=https://<domínio>` e ajuste `CORS_ORIGINS`. |
| `/ready` retorna 503 | `JWT_SECRET` ausente ou curto. Corrija o `.env` e recrie a API (`up -d api`). |
| Build da imagem falha | Veja o log: o estágio de build compila os pacotes do workspace para JS (detalhe no topo de `apps/api/Dockerfile`). Se o erro for de rede no `npm ci`, tente de novo — não há cache de registry no Compose. |
| Porta 80 ocupada | Outro nginx/apache no host? Mude `WEB_PORT=8080` no `.env` e suba de novo. |

## O que foi validado (e o que não foi)

- Validado fora do Docker: os passos de build das duas imagens foram
  executados numa cópia do repo (compilação dos pacotes do workspace para
  JS + `npm run build` da API, do web e da landing), e a API compilada
  subiu com `node` puro respondendo `/health` e `/ready` 200.
- Validado: sintaxe YAML do `docker-compose.prod.yml` e do
  `.github/workflows/ci.yml`; `npm run typecheck` e `npm run build`.
- Validado (piloto EN→PT-BR, em modo demo e com providers mockados):
  consentimento obrigatório verificado na API (403 sem aceite, 1008 na
  conexão, encerramento na revogação), métricas por turno (`session_metrics`,
  sem conteúdo sensível), níveis de cautela da sugestão e limites de plano
  aplicados nas rotas (402) com registro de minutos medidos — 219 testes
  automatizados passando (`npm test`). O roteiro manual está em
  `docs/PILOT_CHECKLIST.md`.
- **Não validado aqui**: o `docker build` das imagens (Docker indisponível
  nesta máquina). O CI tem o job `docker-build` (só build, sem push) que
  valida as imagens a cada push na `main`.
- **Não validado**: deploy real num VPS, TLS e o fluxo com chaves de
  provedor — o guia cobre o caminho, mas a primeira execução num servidor
  real ainda precisa ser acompanhada. Em particular: áudio real de ponta a
  ponta com Deepgram/Anthropic, extensão num Chrome real e a latência de
  STT por turno no `/v1/audio-stream` (o Deepgram não expõe o instante
  por utterance) continuam pendentes no checklist do piloto.
