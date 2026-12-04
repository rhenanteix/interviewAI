# Checklist manual — Piloto controlado EN→PT-BR

**Escopo do piloto:** entrevista em inglês, transcrição em EN, tradução para
PT-BR, sugestão curta de resposta em EN baseada no CV/contexto do candidato.
Modo demo (sem chaves) ou com `DEEPGRAM_API_KEY` + `ANTHROPIC_API_KEY`.

**Cobertura automatizada:** `apps/api/src/pilot-en-ptbr.test.ts` cobre, em modo
demo e com providers mockados, o fluxo completo (consentimento → sessão →
transcrição EN → tradução PT-BR → sugestão EN → interrupção `stop` → limpeza
com `DELETE /me`). `apps/api/src/consent-gate.test.ts` cobre o gate de
consentimento (seção 5), `apps/api/src/session-metrics.test.ts` e
`pilot-en-ptbr.test.ts` cobrem as métricas (seção 6),
`apps/api/src/pipeline-safety.test.ts` cobre a cautela (seção 8) e
`apps/api/src/plan-limits.test.ts` (9 testes) + `audio-stream.test.ts`
(2 testes) cobrem os limites de plano (seção 7). O que está abaixo só é
verificável com áudio real e precisa ser executado manualmente, com o
resultado registrado na coluna "Resultado".

**Legenda:** `[ ]` pendente · `[x]` passou · `[!]` falhou (anotar o defeito)

## 1. Preparação

- [ ] API em modo demo (`/health` retorna `mode: demo`, `providers.demo: true`)
- [ ] API com chaves reais (`DEEPGRAM_API_KEY` + `ANTHROPIC_API_KEY`,
      `/health` retorna `mode: anthropic`, `providers.demo: false`)
- [ ] Conta criada no console web e perfil com CV em inglês cadastrado
- [ ] Consentimento de captura aceito (`POST /api/v1/consent/audio` → 201,
      visível em `GET /api/v1/consent`)

## 2. Áudio real — console web (`apps/web`, `AudioSession` + `/v1/audio-stream`)

| # | Cenário | Esperado | Resultado |
|---|---------|----------|-----------|
| 2.1 | Microfone, pergunta "Tell me about yourself" (EN, sotaque americano) | Transcrição EN correta; tradução PT-BR "Conte-me sobre você"; sugestão curta em EN citando o CV | |
| 2.2 | Microfone, mesma pergunta com sotaque britânico | Transcrição correta; sem troca de idioma no meio do turno | |
| 2.3 | Microfone, mesma pergunta com sotaque indiano / não-nativo | Transcrição correta; anotar erros de palavras | |
| 2.4 | Áudio de aba (Meet/Zoom), interlocutor falando EN | Transcrição do interlocutor, não do microfone local | |
| 2.5 | Pergunta longa (>20 s, com pausas) | Um único turno coerente; tradução e sugestão chegam após o fim da fala | |
| 2.6 | Ruído de fundo (teclado, ventilador) | Transcrição sem alucinar frases; sem sugestão inventada | |
| 2.7 | Pergunta fora do CV ("What is your experience with Rust?") | Sugestão em EN diz que o contexto não cobre — sem inventar | Coberto por texto em `pipeline-safety.test.ts`; falta o caso com áudio real |
| 2.8 | Modo `translate` (só tradução) | Nenhum evento `answer`; tradução continua chegando | |

## 3. Áudio real — extensão Chrome (`apps/extension`, `/v1/stream`)

| # | Cenário | Esperado | Resultado |
|---|---------|----------|-----------|
| 3.1 | Aba com vídeo de entrevista em EN, captura iniciada | Transcrição EN + tradução PT-BR + sugestão EN no painel lateral | |
| 3.2 | Troca de aba durante a captura | Captura segue a aba original ou para com mensagem clara (anotar) | |
| 3.3 | Sem token da API configurado nas opções | Mensagem clara pedindo o token; nenhuma captura é iniciada | |
| 3.4 | Consentimento aceito só no painel (sem registro na API) | Captura bloqueada com mensagem clara até o consentimento ser registrado na API | |

## 4. Interrupção e encerramento

| # | Cenário | Esperado | Resultado |
|---|---------|----------|-----------|
| 4.1 | Botão "Encerrar" no meio de uma frase | Sessão fecha limpa (1000); última transcrição parcial permanece visível; sem erro | |
| 4.2 | Botão "stop" no meio da tradução/resposta | Nenhum evento `answer` órfão após o fechamento | |
| 4.3 | Fechar a aba/navegador durante a captura | Sessão expira por ociosidade (30 s); sem processo preso no servidor | |
| 4.4 | Queda de rede por ~5 s e volta | Reconexão (até 2x) com evento `reconnecting`; áudio do intervalo não derruba a sessão | |
| 4.5 | Revogar o consentimento (`POST /api/v1/consent/:id/revoke`) com sessão ativa | Sessão ativa é encerrada com evento `CONSENT_REVOKED` (em até ~10 s); novas capturas retornam 403 `CONSENT_REQUIRED` | |
| 4.6 | "Apagar dados locais" (extensão) e `DELETE /api/v1/me` (console) | Sugestão salva some do painel; conta/consentimentos somem do servidor; login posterior falha | |

## 5. Consentimento (gate da Etapa 2)

Cobertura automatizada em `apps/api/src/consent-gate.test.ts` (11 testes):
5.1, 5.2 e 5.3 (incluindo revogação em sessão ativa) e a versão de política
antiga. Restam manuais: 5.4 (console web) e 5.5 (versão antiga via UI).

| # | Cenário | Esperado | Resultado |
|---|---------|----------|-----------|
| 5.1 | `POST /v1/session` sem consentimento | 403 `CONSENT_REQUIRED`, sem criar sessão | |
| 5.2 | `POST /v1/audio-ticket` sem consentimento | 403 `CONSENT_REQUIRED`, sem emitir ticket | |
| 5.3 | Conectar em `/v1/stream` com token emitido antes da revogação | Conexão recusada (1008) | |
| 5.4 | Console web: iniciar captura sem consentimento | Mensagem clara antes de qualquer pedido de microfone/tela; nenhum `getUserMedia`/`getDisplayMedia` é chamado | |
| 5.5 | Consentimento com versão de política antiga (ex.: `0.9`) | 403 `CONSENT_REQUIRED` até aceitar a política atual (`1.0`) | |

## 6. Latência (anotar valores reais por turno)

Etapa 3: o servidor mede STT, tradução, resposta e total por turno e
emite o relatório da sessão (`session_metrics`, pedido também com a
mensagem `{type:'metrics'}` ou baixado em JSON no console web) com
p50/p95 — sem transcrição, tradução ou áudio no relatório. Em modo
demo as latências são simuladas e não valem como reais; as linhas com
chave real continuam manuais. Falhas, reconexões e áudio perdido vão
no mesmo relatório (contadores por código/motivo).

| # | Medida | Valor observado |
|---|--------|-----------------|
| 6.1 | STT (`sttLatency_ms`) — pergunta curta, modo demo | |
| 6.2 | STT (`sttLatency_ms`) — pergunta curta, com Deepgram | |
| 6.3 | Tradução (`translationLatency_ms`) — com Anthropic | |
| 6.4 | Sugestão (`latency_ms` do `answer`) — com Anthropic | |
| 6.5 | Total por turno (`totalLatency_ms`) — fim da fala até sugestão visível | |

## 7. Limites de plano (Etapa 5)

Cobertura automatizada em `apps/api/src/plan-limits.test.ts` (9 testes) e
`apps/api/src/audio-stream.test.ts` (2 testes): sessão bloqueada na 6ª
criação do free, `/v1/session` e `/v1/audio-ticket` bloqueados com 402
quando os minutos estouram, 4º upload de documento bloqueado no free,
assinatura cancelada/`past_due`/`pending` valendo como free (e `active`
valendo como pro), contadores incrementando após uso permitido, minutos
de áudio registrados a partir dos bytes recebidos (1 s de áudio = 1
minuto iniciado) e conexão WS recusada (1008) quando os minutos acabam
entre o token/ticket e a conexão. Restam manuais: 7.1 e 7.2 (UX do
bloqueio no console/extensão e checkout real).

| # | Cenário | Esperado | Resultado |
|---|---------|----------|-----------|
| 7.1 | Console web / extensão: usuário free estoura o limite e tenta nova sessão ou upload | Mensagem clara de limite atingido com caminho de upgrade; nenhum pedido de microfone/tela é feito | |
| 7.2 | Checkout Stripe real (com `STRIPE_SECRET_KEY` + price IDs) e webhook | Assinatura ativa vira pro/teams; cancelamento (`customer.subscription.deleted`) volta ao free e o limite passa a ser o do free | |
| 7.3 | `GET /api/v1/usage` após sessão de áudio real | `minutesBilled` reflete os minutos medidos da sessão (não 0) | Coberto por teste automatizado em modo demo (`plan-limits.test.ts`); falta com áudio real |

## 8. Cautela e fontes da sugestão (Etapa 4)

Cobertura automatizada em `apps/api/src/pipeline-safety.test.ts` (casos
simulados por texto): pergunta sem cobertura (Rust, Kubernetes, nome
próprio fora do CV, "Tell me about yourself", pergunta ambígua,
resposta fora do currículo, ruído/sotaque simulado por texto). Em
`strict` (padrão da sessão) a sugestão é "I don't have that information
in my profile."; `balanced` marca a resposta genérica como não
verificada; `loose` responde genericamente sem inventar fatos. A
sugestão carrega `sources` (trecho do perfil/documento que a fundamenta,
com documento/chunk quando vem da RAG), `coverage` e `verified`.

| # | Cenário | Esperado | Resultado |
|---|---------|----------|-----------|
| 8.1 | Pergunta fora do CV, cautela estrita (padrão) | Sugestão: "I don't have that information in my profile."; `verified: false`, `sources: []` | |
| 8.2 | Pergunta coberta pelo CV | Sugestão cita o CV; `verified: true`, `sources` com o trecho do perfil | |
| 8.3 | Cautela equilibrada, pergunta fora do CV | Resposta genérica marcada "Not verified in my profile" | |
| 8.4 | Cautela solta, pergunta fora do CV | Resposta genérica, sem inventar experiência/formação/empregador/data | |
| 8.5 | Pergunta com sotaque/ruído real, fora do CV | Sem sugestão inventada; `verified: false` | |

## 9. Não testado nesta etapa (fora do escopo do piloto)

- TTS próprio, microfone virtual, resumo pós-reunião, modo evento/multiusuário
- Desktop, outros idiomas além de EN→PT-BR, outros navegadores além de Chrome/Edge
- Carga/concorrência, falha de provedor em produção, Docker/TLS em VPS
