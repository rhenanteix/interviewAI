# Redesign InterviewIA — rumo a uma startup funcional

> Branch: `redesign-startup` (a partir de `pilot-en-ptbr`).
> Passo 1: levantamento + fundação do design system. Nenhuma tela foi
> alterada neste passo; landing e console continuam exatamente como estavam.

## 1. Estado atual levantado (2026-12-04)

### apps/landing — site público (porta 5173, proxy `/app` → 5174)

> **Passo 2 (2026-12-04): landing reconstruída** — ver §4. O que segue
> é o levantamento original, mantido como registro do estado anterior.

- Um único componente em `apps/landing/src/main.tsx` (1 linha minificada,
  ~14 KB): nav, hero com mock de sessão EN → PT-BR, 3 recursos, seção de
  plataformas (Zoom/Teams/Discord/OBS/Meet/Slack), "como funciona" em 3
  passos, CTA final e rodapé. I18n embutido: pt-BR, en, es, zh-CN, com
  persistência em `localStorage` (`interviewia-locale`).
- `apps/landing/src/style.css`: tema escuro próprio (fundo `#071320`,
  acento menta `#50dfb9`), CSS todo à mão, sem variáveis.
- **Problemas encontrados:**
  - `main.tsx` é uma única linha minificada — ilegível e difícil de manter;
    qualquer edição da landing exige reescrever/formatar o arquivo.
  - O CSS mistura regras da landing com regras do console (`.audio-lab`,
    `.meter`, media queries de `.hero`/`.platform-section` duplicadas no
    fim do arquivo) — resíduo de quando os dois frontends dividiam estilo.
  - O link "Abrir console" aponta para `/app/` (console na 5174 via proxy
    do Vite) — funciona em dev, mas não há fallback se o console estiver
    fora do ar.
  - `docs/images/*.png` (hero, live-session, console, extension) existem
    no working tree desta branch, mas a landing não os usa (o hero usa um
    mock em CSS/JSX).
  - A seção de plataformas anuncia Zoom/Teams/Discord/OBS como se a
    integração existisse; o texto de rodapé admite que o microfone virtual
    "requer um dispositivo instalado". Revisar o copy no passo da landing
    para não prometer o que não existe.

### apps/web — console (porta 5174, base `/app/`)

- `apps/web/src/main.tsx` (413 linhas): shell com sidebar (Streaming
  Deepgram, Estúdio de áudio, Ao vivo, Histórico, Perfil e contexto),
  `AuthGate` (login/registro), toolbar de sessão (modo, cautela, idioma
  de destino), painéis transcrição/tradução/sugestão e composer com
  microfone do navegador. Estado de demo via `GET /capabilities`
  (`platform.ts`) + evento `status` do WebSocket; selo "IA DEMONSTRATIVA
  OU NÃO CONFIGURADA" / "IA CONFIGURADA".
- Views: `streaming.tsx` (Deepgram, consentimento, métricas, fontes),
  `audio-lab.tsx` (teste de microfone local), `history.tsx` (sessões +
  registros locais), `profiles.tsx` (perfis/documentos), `auth.tsx`
  (login/registro com split escuro), `platform.ts` + `api.ts` (cliente
  tipado, refresh de token, consentimento LGPD).
- **Problemas encontrados:**
  - `apps/web/src/style.css` contém **dois temas empilhados**: uma base
    clara (fundo `#f6f8fb`, botão azul `#2d67c5`) e, no fim do arquivo, um
    override escuro "v0.9" que vence por cascata (fundo `#090e19`,
    botão menta `#58e4bd`). O tema claro está morto na prática; o arquivo
    tem ~2 temas, regras duplicadas e media queries da landing copiadas.
  - `apps/web/src/landing.tsx` é **código morto**: uma versão antiga da
    landing, completa, que nada importa (a landing real vive em
    `apps/landing`). Candidata a remoção num passo de limpeza — não
    removida aqui para manter o passo 1 aditivo.
  - `index.html` tem título genérico "Copilot Live" (não "InterviewIA") e
    falta o `<!doctype html>`.
  - O selo de demo e os textos sobre IA simulada ("Sem chave Anthropic,
    a IA é simulada") estão corretos e devem ser preservados no redesign:
    o modo demo sem chaves continua funcionando.
  - Dependência `@interviewia/shared` já usada pelo console; `lucide-react`
    está instalado mas pouco usado (ícones hoje são caracteres unicode
    ◉ ✦ ♫ ◷ ♧ — padronizar ícones é trabalho do passo do console).

### Backend / outros (não tocados)

- `apps/api`, `packages/providers`, `packages/shared`, `apps/extension` e
  `apps/desktop` não foram alterados. Contratos de API preservados.
- `apps/api/data/local.json` continua público no histórico (pendência
  conhecida: trocar a senha e remover o arquivo — fora do escopo do
  redesign).

## 2. Decisões do design system — `packages/ui`

Novo pacote `packages/ui` (não um subdiretório de `packages/shared`):
`shared` guarda contratos/validação (zod) sem nenhuma dependência de UI;
misturar tokens e componentes React ali quebraria essa separação. O novo
pacote segue a mesma convenção source-only (`main`/`types` →
`src/index.ts`, scripts `typecheck` + `test`).

### Identidade

- Nome **InterviewIA** mantido.
- Visual: bonito, limpo, moderno, fácil de usar. Tema **claro por
  padrão** (o console e a landing convergem para ele); tema escuro via
  `<html data-theme="dark">` para as superfícies que pedem escuro
  (console ao vivo, auth).
- Paleta (continuidade com a identidade existente — menta `#50dfb9` /
  `#58e4bd` e azul-marinho `#101c32`):
  - Ação primária em fundo claro: verde-azulado `#0b8a6e` (AA com texto
    branco); menta vivo `#4ee0b4` reservado a superfícies escuras.
  - Fundo claro `#f6f8fb`, superfície `#ffffff`, borda `#e2e8f0`,
    texto `#17253d`, texto secundário `#64748b`.
  - Fundo escuro `#0b111e`, superfície `#111b2b`, borda `#29394d`.
  - Semânticas: sucesso `#15803d`, aviso `#b45309`, perigo `#b91c1c`,
    info `#1d4ed8` (variantes claras para o tema escuro).
- Tipografia: Inter com fallback de sistema; títulos com tracking
  apertado (`-0.02em`); eyebrow/kicker em caixa alta com `0.14em`.
- Espaçamento base 4px; raios `sm 8 / md 10 / lg 16 / xl 22 / full`;
  sombras `sm / md / lg / xl`.

### Componentes base (passo 1)

`Button` (primary/secondary/ghost/danger; sm/md/lg; block),
`Card` (+ Header/Title/Description/Footer), `Badge`
(neutral/brand/success/warning/danger/info — `warning` cobre o selo de
modo demo), `Field` + `Input`/`Textarea`/`Select`/`Label` (com hint,
erro e `aria-invalid`), `Eyebrow`. Estilos em `components.css` com
classes prefixadas `ia-*`; tokens em `tokens.css` (`--ia-*`) e em
`tokens.ts` (valores em JS, com testes).

Uso:

```tsx
import { Button, Card, Badge, Field, Input } from '@interviewia/ui';
import '@interviewia/ui/components.css'; // uma vez, no entrypoint do app
```

Regras: o pacote não importa nada de `apps/*` nem conhece backend,
chaves ou modo demo; novos componentes usam só variáveis `--ia-*` e
vêm com teste de renderização (`react-dom/server`).

## 3. Plano das próximas etapas

1. **Landing (passo 2 — feito 2026-12-04):** ver §4.
2. **Console (passo 3 — feito 2026-12-04):** ver §5. `apps/web`
   migrado para o design system (novo `style.css` com tokens,
   componentes `@interviewia/ui`, ícones `lucide-react`), título
   "InterviewIA — Console" e `<!doctype>` em `index.html`,
   `landing.tsx` removida após confirmar que nada a importava.
3. **Final (passo 4 — feito 2026-12-04):** ver §6. Extensão com
   alinhamento visual mínimo aos tokens, README atualizado, capturas
   reais das novas telas em modo demo e verificação final
   (typecheck/testes/build de todos os workspaces).
4. **Verificação final:** typecheck + testes + build verdes; modo demo
   sem chaves funcionando; sem push/PR sem autorização explícita.

## 4. Passo 2 — landing reconstruída (2026-12-04)

Branch `redesign-startup`; commits `160c71e`, `94802f1`, `5d58bb5`
(+ testes/docs). Nenhum push/PR; backend, console, extensão e desktop
não foram tocados; modo demo preservado.

### Estrutura nova (`apps/landing/src/`)

- `main.tsx` — entrypoint: importa `@interviewia/ui/components.css`
  (tokens + componentes) e `./style.css`, renderiza `App`.
- `App.tsx` — `LandingPage` pura (recebe o idioma; usada nos testes)
  + `App` com o idioma em `localStorage` (`interviewia-locale`).
- `i18n.ts` — dicionário tipado a partir do pt-BR (`Messages =
  typeof ptBR`): pt-BR/en/es/zh-CN; faltar uma chave em qualquer
  idioma é erro de typecheck. `DEMO_SCRIPT` (pergunta/tradução/
  sugestão) é fixo em EN→PT-BR e não é traduzido — é o fluxo
  demonstrado, igual em todos os idiomas.
- `components/`: `Nav` (seletor de idioma com `Select` do sistema +
  CTA para `/app/`), `Hero`, `LiveDemo`, `Features`, `HowItWorks`,
  `Plans`, `Privacy`, `Faq`, `Footer`, `SectionHeading`.
- `style.css` — reescrito do zero com as variáveis `--ia-*`; tema
  claro por padrão. O CSS escuro antigo e as regras do console
  (`.audio-lab`, `.meter`) foram removidos.
- `landing.test.tsx` — 9 testes (vitest + `renderToString`): hero e
  CTA para `/app/`, selo de demo, planos, ausência de promessas
  falsas, LGPD, paridade de chaves i18n e renderização nos 4 idiomas.
- `package.json`: dependência `@interviewia/ui` 0.1.0 + script `test`
  (vitest). `vite-env.d.ts` para os imports de CSS no typecheck.

### O que mudou na página

- **Hero claro** com a demonstração ao vivo EN→PT-BR refeita como
  componente: 4 passos (pergunta → transcrição → tradução → sugestão
  com fonte do CV) que avançam sozinhos, com reproduzir/pausar,
  recomeço e clique num passo. Selo `Badge` warning "Demonstração
  simulada" + nota explicando que não há áudio real. O roteiro
  completo fica visível; o passo ativo é destacado.
- **Seções:** Recursos (6, todos reais — transcrição, tradução,
  sugestão com fontes, consentimento, métricas, limites), Como
  funciona (3 passos), Planos, LGPD, FAQ (6, em `<details>`), CTA
  final + rodapé.
- **Copy corrigido:** a seção de plataformas (Zoom/Teams/Discord/OBS/
  Meet/Slack) foi removida. O FAQ responde que não há integração
  direta com Meet/Zoom/Teams — o áudio vem do microfone ou da aba do
  navegador. Nada de microfone virtual nem de TTS próprio (o TTS do
  console é do navegador; não é anunciado na landing).
- **Planos reais** de `apps/api/src/billing.ts` (PLANS): Free R$ 0
  (5 sessões/mês, 30 min de áudio/mês, 3 documentos, 1 agente), Pro
  R$ 49/mês (100 sessões, 600 min, 50 documentos, 5 agentes), Teams
  R$ 149/mês (1.000 sessões, 5.000 min, 500 documentos, 25 agentes).
  Nota de rodapé: assinatura gerenciada no console, cobrança via
  Stripe quando configurado.
- **LGPD:** consentimento explícito antes de capturar, áudio não
  armazenado por padrão, exportação/exclusão total e revogação
  imediata (encerra sessões ativas).
- Responsivo (breakpoints 1000px e 700px) e `prefers-reduced-motion`
  respeitado. CTAs continuam apontando para o console real (`/app/`).

### Verificação (passo 2)

- `npm run typecheck -w @interviewia/landing` ✓
- `npm run test -w @interviewia/landing` ✓ — 9 testes passando
- `npm run build -w @interviewia/landing` ✓ — `dist/` gerado

### Pendente (não feito neste passo)

- Captura de tela da landing para revisão visual: não há Chrome/
  Chromium instalado neste ambiente para headless screenshot do
  `dist/` construído. Fica para a etapa final (ou rodar `npm run dev`
  e abrir http://localhost:5173 no navegador).
- `docs/images/*.png` continuam sem uso: a demo do hero é o mock em
  JSX, que mostra o fluxo melhor que uma imagem estática. Decidir na
  etapa final se alguma imagem entra (ex.: na seção de recursos) ou
  se os arquivos saem do repo.
- O link "Abrir console" (`/app/`) não tem fallback se o console
  estiver fora do ar (pendência já conhecida do passo 1).
- O `index.html` da landing continua minificado em 1 linha (só o
  título/meta, sem CSS/JS inline); formatar é cosmético e ficou de fora.

## 5. Passo 3 — console redesenhado (2026-12-04)

Branch `redesign-startup`; commits `d37b25c`, `26e6ac2`, `cc2d027`,
`eb556ec`, `6050005` (+ docs). Nenhum push/PR; backend, landing,
extensão e desktop não foram tocados; modo demo preservado; contratos
de API preservados (`/v1/realtime`, `/v1/ws-ticket`,
`/v1/audio-stream`, `/v1/audio-ticket`, REST, auth, consentimento,
limites de plano).

### Estrutura nova (`apps/web/src/`)

- `main.tsx` — shell novo com o design system: sidebar escura com
  ícones `lucide-react` (sem os caracteres unicode ◉ ✦ ♫ ◷ ♧),
  Dashboard como tela inicial, selo de demo com `Badge` do sistema
  (warning "IA demonstrativa ou não configurada" / success "IA
  configurada"). A lógica da sessão ao vivo foi preservada
  (WebSocket `/v1/realtime`, `SpeechRecognition`, salvar turno
  local, regenerar) — só a apresentação mudou.
- `components/dashboard.tsx` — Dashboard puro (props, testável):
  plano atual + uso do mês (sessões/minutos/documentos/agentes com
  barras e alerta a partir de 80%), botão "Iniciar sessão ao vivo"
  (1 clique: o clique é o gesto que dispara a conexão na tela ao
  vivo), últimas 5 sessões, e "Como funciona" em 3 passos (aceite de
  captura → falar/digitar → responder com contexto).
- `components/metrics.tsx` — `SessionMetricsPanel`: tabela p50/p95
  por etapa (STT/tradução/resposta/total), turnos, reconexões, áudio
  perdido e falhas; aviso de que as latências do modo demo não são
  reais; botão de exportar o relatório JSON.
- `components/settings.tsx` — `PlanPrivacyView` (Plano e
  privacidade): status do aceite LGPD (aceito em + versão da
  política, aceitar e revogar via `POST /api/v1/consent/:id/revoke`,
  com confirmação e aviso de que a revogação encerra sessões ativas),
  histórico de aceites e plano/uso do mês. Preços citados são os
  reais (Free R$ 0, Pro R$ 49/mês, Teams R$ 149/mês).
- `platform.ts` — `getUsageSummary()` (`GET /api/v1/billing/usage`),
  `listPlans()` (`GET /api/v1/billing/plans`), `listConsents()` e
  `revokeConsent()` (`/api/v1/consent`), `activeAudioConsent()` e
  `ApiError` (status + código do backend) com `isPlanLimitError()`;
  `okOrThrow` agora prefere a `message` pt-BR do backend (o corpo
  402 já traz uso/limite).
- `api.ts` — `API` não lê mais `location` no topo sem guarda
  (`typeof location !== 'undefined'`), para o módulo ser importável
  nos testes em Node; comportamento no navegador inalterado.
- `streaming.tsx` — mesma lógica (ticket, PCM16, consentimento,
  cautela, TTS do navegador); apresentação em cards com o painel de
  métricas p50/p95 e fontes da sugestão.
- `history.tsx` / `profiles.tsx` — componentes do sistema; perfis e
  documentos com o limite do plano visível ("X de N documentos no
  plano Free") e o erro 402 tratado na UI com a mensagem do backend
  + próximo passo ("Exclua um documento ou faça upgrade").
- `auth.tsx` — componentes do sistema; única superfície escura
  restante, via `data-theme="dark"` no elemento (o login mantém o
  pitch escuro original).
- `audio-lab.tsx` — mesma lógica de teste de microfone; apresentação
  no design system.
- `style.css` — reescrito do zero com as variáveis `--ia-*`: os dois
  temas empilhados (base clara morta + override escuro "v0.9") foram
  removidos, junto com as media queries da landing copiadas.
- `index.html` — `<!doctype html>`, título "InterviewIA — Console",
  meta description em pt-BR.
- `landing.tsx` — **removida**: confirmado por grep que nada a
  importava (a landing real vive em `apps/landing`).
- `web.test.tsx` — 10 testes (vitest + `renderToString`): dashboard
  (plano, uso, atalho de 1 clique, últimas sessões, estado vazio),
  métricas (p50/p95 por etapa, aviso de demo, falhas/reconexões) e
  erro 402 (`isPlanLimitError`, nomes dos planos).

### Sessão ao vivo — o que mudou

- Transcrição, tradução e sugestão em 3 cards (sugestão em destaque,
  ocupando a largura toda); cautela visível e selecionável, com a
  descrição do nível exibida; fontes do RAG como lista (com borda
  verde quando verificado, âmbar quando não verificado); contador de
  turnos e latência do último turno no rodapé.
- **Consentimento antes de capturar:** `connect()` chama
  `ensureAudioConsent()` antes de qualquer captura; sem aceite válido
  aparece o banner de aceite e a sessão não inicia (o servidor
  também barra com 403 CONSENT_REQUIRED). O selo de demo e os textos
  de IA simulada foram preservados.
- Dashboard → sessão ao vivo em 1 clique (`autoStartRef` + efeito na
  troca de view); o clique do dashboard é o gesto do usuário que
  dispara a conexão.

### Verificação (passo 3)

- `npm run typecheck -w @interviewia/web` ✓
- `npm run test -w @interviewia/web` ✓ — 10 testes passando
- `npm run build -w @interviewia/web` ✓ — `dist/` gerado
  (`index.html` 0,62 kB com o título correto)
- Regressão: `typecheck` de `@interviewia/ui` e
  `@interviewia/landing` ✓; testes da landing ✓ (9 passando)

### Pendente (não feito neste passo)

- Revisão visual do console no navegador (dev em
  http://localhost:5174 ou `dist/` servido): não há Chrome/Chromium
  neste ambiente para screenshot headless. Validar layout
  responsivo (sidebar colapsada ≤850px), o fluxo de 1 clique do
  dashboard e o banner de consentimento com a API rodando.
- Fluxo real com a API rodando (login, consentimento, sessão ao vivo
  e streaming, upload com plano estourado retornando 402): verificado
  só em testes de renderização + typecheck/build; a UI depende dos
  endpoints já existentes, sem contrato novo.
- Upgrade de plano: a UI avisa o limite e orienta excluir ou fazer
  upgrade, mas não há fluxo de checkout no console (o checkout Stripe
  existe no backend — `POST /api/v1/billing/checkout`); fica para
  uma etapa de billing.
- Exportação/exclusão total da conta (LGPD) continuam só na API
  (`GET /api/v1/export`, `DELETE /api/v1/me`); a tela de Plano e
  Privacidade apenas menciona os endpoints.

## 6. Passo 4 (final) — extensão, documentação e capturas (2026-12-04)

Branch `redesign-startup`; commits `af35110` (extensão) e `b3f5773`
(capturas) + o commit de docs com o README e este arquivo. Nenhum
push/PR; backend não tocado (nenhum arquivo de `apps/api`,
`packages/providers` ou `packages/shared` mudou neste passo); modo
demo preservado; sem chaves reais.

### Extensão — alinhamento visual mínimo

- `apps/extension/src/sidepanel.css` e `options.css` passam a usar as
  variáveis `--ia-*` do tema escuro de `packages/ui/src/tokens.css`
  (copiadas no topo de cada arquivo, com comentário de origem — a
  extensão é CSS puro e não depende do pacote React): fundo `#0b111e`,
  superfície `#111b2b`, borda `#29394d`, acento menta `#4ee0b4`,
  texto `#ecf4ff`, fonte Inter, raios do sistema. O botão primário
  agora é menta com texto escuro; chips de estado, selo de demo, erro
  e indicador de captura usam as semânticas do tema.
- Só valores mudaram — mesmos seletores, ids e classes; nenhum
  `.ts`/`.html` tocado. Fluxo preservado: consentimento via API
  (`consent.ts`), envio de Bearer no offscreen (`offscreen.ts`,
  correção do piloto), captura/reconexão (`sidepanel.ts`,
  `background.ts`). `popup.html` não tem CSS próprio e foi mantido
  como está.
- Verificação: `typecheck` + `build` da extensão ✓ (o build gera
  `dist/` com os novos CSS).

### Capturas reais do redesign

- Geradas com Google Chrome headless sobre os dists construídos
  (`npm run build`) servidos por `vite preview` (landing `:5173`,
  console `:5174/app/`) + API real em modo demo (`DATA_FILE`
  temporário em `/tmp`, `JWT_SECRET` descartável, sem chaves de
  provedor). Login feito pela UI real do console (AuthGate em modo
  login); consentimento de áudio aceito via API antes de abrir a
  sessão ao vivo.
- Por que Chrome baixado: o Chrome embutido do ambiente
  (`/opt/meta-chromium/chrome`) não inicia ("Hatch WebGL domain
  policy is required for browser startup") e o download do Chromium
  via Playwright falhou; o Chrome estável 158 foi baixado de
  `dl.google.com` e extraído em `~/chrome-dl` (fora do repo).
  Automação com `puppeteer-core` (script em `/tmp/shot/shots.mjs`,
  fora do repo; não commitado).
- Arquivos em `docs/images/`:
  - `hero-redesign.png` — hero da landing, 1440×900 (demo EN→PT-BR
    no passo da transcrição).
  - `landing-redesign.png` — página inteira da landing (registro;
    não referenciada no README).
  - `console-redesign.png` — dashboard logado (plano Free, uso do
    mês zerado, últimas sessões vazias).
  - `live-redesign.png` — sessão ao vivo conectada em demo, com o
    selo "IA demonstrativa ou não configurada"; os 3 cards estão
    vazios porque não houve fala nem entrada de texto no headless —
    é o estado real da tela, não um mock.
- Referenciadas no README: hero, ao vivo e dashboard. Observado nas
  capturas: o navegador registra um 404 de recurso estático
  (`/favicon.ico` — não existe favicon nos dists; pré-existente,
  cosmético, fora do redesign).
- As imagens antigas (`hero.png`, `live-session.png`, `console.png`,
  `extension.png`) continuam no repo sem uso no README — decidir
  depois se saem; `extension.png` mostra o painel com o visual
  anterior (o layout é o mesmo, só as cores mudaram).

### README

- Hero e imagens da seção Demonstração trocadas pelas capturas do
  redesign; nova seção "Redesign — novo visual (2026-12-04)" (o que
  mudou, como rodar landing + console em demo, link para este
  documento); contagem de testes atualizada para 257 (badge, status e
  Verificações).

### Verificação final (2026-12-04, nesta branch)

- `npm run typecheck` ✓ — 7 workspaces (api, extension, landing,
  web, providers, shared, ui); desktop não tem script typecheck
  (scaffold, pré-existente).
- `npm run lint` — exit 0, mas **é no-op**: nenhum workspace define
  script `lint` (pré-existente; o ESLint está nas devDependencies da
  raiz sem script que o invoque). Nada foi lintado de fato.
- `npm test` ✓ — **257 passando**: api 139, landing 9, web 10,
  providers 73, shared 7, ui 19; extension sem arquivos de teste
  (`--passWithNoTests`); desktop sem script de teste. (Uma primeira
  tentativa falhou parcialmente por falta de espaço em `/tmp` — tmpfs
  de 512 MB cheio pela extração do Chrome — e contenção de CPU; após
  liberar `/tmp` e rodar sem concorrência, tudo passou.)
- `npm run build` ✓ — todos os workspaces (api tsc, desktop
  scaffold, extension vite, landing tsc+vite, web tsc+vite,
  providers, shared, ui).

### O que NÃO foi validado (fica pendente)

- Áudio real de ponta a ponta com chaves (Deepgram/Anthropic): as
  capturas e os testes usam o modo demo; latências demo são
  simuladas.
- Extensão num Chrome real: só typecheck/build + revisão do CSS;
  carregar `apps/extension/dist` em `chrome://extensions` e testar
  captura/consentimento num Chrome real continua manual.
- Deploy/TLS e `docker build`: não validados neste redesign
  (pendência já conhecida).
- Layout responsivo do redesign conferido só em 1440×900 (desktop);
  sidebar colapsada ≤850px e telas menores não foram capturadas.
- Fluxo de checkout/upgrade de plano no console (só aviso +
  orientação; sem checkout na UI).
- Exportação/exclusão total da conta continuam só na API.
- `apps/api/data/local.json` público no histórico: trocar a senha e
  remover o arquivo (pendência conhecida, fora do redesign).
- `docs/images/*.png` antigos sem uso no README; link "Abrir
  console" (`/app/`) sem fallback se o console estiver fora do ar;
  `index.html` da landing continua minificado em 1 linha.
