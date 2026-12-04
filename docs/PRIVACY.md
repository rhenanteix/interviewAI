# Privacidade e LGPD — InterviewIA

> Documento em português, alinhado à Lei Geral de Proteção de Dados
> (Lei nº 13.709/2018). Versão da política: **1.0** (Fase 4, 2026-12-04).
> Este documento descreve o comportamento atual do sistema; não é
> aconselhamento jurídico.

## 1. Princípios

- **Nada de áudio ou transcrição persistido por padrão.** O áudio do
  microfone/aba é transmitido para transcrição em tempo real e descartado;
  nada é gravado em disco pela API ou pela extensão, salvo quando o
  usuário opta explicitamente por salvar a sessão.
- **Minimização.** A API só guarda o necessário para funcionar: conta,
  perfis (contexto de entrevista), documentos enviados para o RAG,
  sessões e turnos (quando o usuário salva), consentimentos e assinatura.
- **Consentimento antes da captura.** A captura de áudio exige
  consentimento explícito do usuário (primeiro uso, na extensão e no
  console web). O aceite é registrado com timestamp, escopo
  (`audio_capture`) e versão desta política
  (`POST /api/v1/consent/audio`) e é **verificado pela API** antes de
  criar sessão de streaming, emitir ticket de áudio e aceitar conexões
  WebSocket — sem aceite válido, nada captura (403 `CONSENT_REQUIRED` /
  fechamento 1008). A revogação (`POST /api/v1/consent/:id/revoke`)
  encerra a sessão ativa em até ~10 s (`CONSENT_REVOKED`).
- **Sem envio a terceiros sem consentimento.** Sem chaves de provedor
  configuradas, o sistema roda em modo demo local e nada sai da máquina.
  Com `DEEPGRAM_API_KEY`/`ANTHROPIC_API_KEY`, áudio e texto vão apenas
  para esses provedores, durante a sessão.

## 2. Dados coletados

| Dado | Base legal (LGPD) | Onde fica |
|------|-------------------|-----------|
| E-mail, nome, hash da senha | Execução de contrato (art. 7º, V) | `users` |
| Perfis de entrevista (contexto, idioma, tom) | Execução de contrato | `profiles` |
| Documentos enviados (CV etc.) e chunks | Execução de contrato | `documents`, `document_chunks` |
| Sessões e turnos (original, tradução, resposta) | Consentimento / execução de contrato | `sessions`, `turns` |
| Consentimento de áudio (escopo, versão da política, aceite/revogação) | Consentimento (art. 7º, I; art. 8º) | `consent_records` |
| Assinatura e uso (plano, status, contadores) | Execução de contrato | `subscriptions`, `usage_counters` |
| Refresh tokens (só o hash SHA-256) | Execução de contrato | `refresh_tokens` |
| Áudio bruto e transcrição ao vivo | — | **Não persistidos** |

Os dados de terceiros (por exemplo, a fala do entrevistador captada na
aba) só são processados durante a sessão, com o consentimento do usuário
da conta. O usuário é responsável por informar o entrevistador quando a
legislação local exigir.

## 3. Retenção

- **Áudio:** não é gravado. O fluxo de áudio existe só em memória
  durante o streaming.
- **Transcrição/turnos:** só persistem se a sessão for salva pelo
  usuário. Sessões podem ser apagadas individualmente
  (`DELETE /api/v1/sessions/:id`) a qualquer momento.
- **Documentos:** ficam até o usuário apagá-los
  (`DELETE /api/v1/documents/:id`); os chunks são apagados junto.
- **Consentimentos:** o histórico de aceite e revogação é mantido como
  registro de conformidade; é apagado junto com a conta
  (`DELETE /api/v1/me`).
- **Assinatura e uso:** mantidos enquanto a conta existir; apagados com
  a conta. Contadores de uso são mensais (`YYYY-MM`).
- **Conta:** apagada integralmente por `DELETE /api/v1/me` (ver § 5).

Não há retenção automática por prazo fixo além do descrito acima; a
exclusão é iniciada pelo usuário.

## 4. Direitos do titular (LGPD, art. 18)

| Direito | Como exercer |
|---------|--------------|
| Acesso e portabilidade (II) | `GET /api/v1/export` — devolve usuário, perfis, documentos (texto + chunks), sessões (com turnos), consentimentos, assinatura e uso, em JSON |
| Eliminação (VI) | `DELETE /api/v1/me` — apaga conta e todos os registros associados (ver § 5) |
| Revogação do consentimento (§ 5º do art. 8º) | `POST /api/v1/consent/:id/revoke` — a revogação fica registrada; a captura de áudio para após a revogação |
| Confirmação e acesso | `GET /api/v1/me`, `GET /api/v1/consent`, `GET /api/v1/billing/subscription` |
| Correção | `PATCH /api/v1/profiles/:id` (perfis); demais dados, via export + exclusão + novo envio |

## 5. Exclusão total — o que `DELETE /api/v1/me` apaga

- Conta (`users`) e refresh tokens (todos revogados antes).
- Perfis, documentos **e seus chunks**, sessões **e seus turnos**,
  integrações, webhooks, eventos de auditoria e memberships.
- Assinatura e contadores de uso (`subscriptions`, `usage_counters`).
- Registros de consentimento (`consent_records`).
- No Postgres, as chaves estrangeiras `ON DELETE CASCADE` garantem a
  remoção; no modo JSON local, os arquivos `local.json`,
  `billing.json` e `consent.json` são limpos dos registros do usuário.
- O que **não** é apagado por esta rota: dados já exportados pelo
  usuário (`GET /api/v1/export`) e dados em backups externos, se houver.

## 6. Planos e limites (cobrança)

| Plano | Sessões/mês | Minutos de áudio/mês | Documentos | Agentes (perfis) | Preço |
|-------|-------------|----------------------|------------|------------------|-------|
| free | 5 | 30 | 3 | 1 | R$ 0 |
| pro | 100 | 600 | 50 | 5 | R$ 49/mês |
| teams | 1000 | 5000 | 500 | 25 | R$ 149/mês |

Os limites são **aplicados** pela API, não só consultados: sessões/mês
são validadas antes de `POST /api/v1/sessions` e `POST /v1/session`;
minutos de áudio/mês, antes de `POST /v1/audio-ticket` e na aceitação
das conexões WebSocket (`/v1/stream`, `/v1/audio-stream`); documentos,
antes do upload. Sem saldo, a API responde 402 `PLAN_LIMIT_EXCEEDED`
(com `plan`, `kind`, `limit` e `used`). O uso atual está em
`GET /api/v1/billing/usage` e `GET /api/v1/usage` (números reais, não
mais zerados). Os minutos de áudio são medidos dos bytes de áudio de
fato recebidos na sessão (PCM16 mono 16 kHz; minuto iniciado conta
como consumido) e registrados no fechamento da sessão — sem áudio,
nada é registrado. Só a assinatura `active`/`trialing` vale como plano
pago; `pending`, `past_due` e `canceled` voltam ao free. Sem
`STRIPE_SECRET_KEY`, o checkout roda em modo mock e nenhuma cobrança
real acontece.

## 7. Segurança

- Senhas com bcrypt; refresh tokens guardados só por hash SHA-256, com
  rotação e revogação; access token JWT de 15 minutos.
- A chave secreta do Stripe nunca aparece em logs ou respostas; o
  webhook verifica a assinatura HMAC SHA-256 (`STRIPE_WEBHOOK_SECRET`).
- Cookies de refresh `HttpOnly`; `helmet` ativado na API.

## 8. O que ainda falta para produção

- Encarregado (DPO) e canal de contato para pedidos de titulares.
- Registro das operações de tratamento (art. 37) e relatório de impacto
  (art. 38), quando aplicável.
- Contratos (DPA) com Deepgram/Anthropic/Stripe e definição de
  suboperadores.
- O gate de consentimento é verificado pela API desde o piloto (Etapa 2);
  falta a mensagem clara no console web e na extensão quando a captura é
  bloqueada por falta de consentimento ou por limite de plano (item
  manual 5.4 do checklist do piloto) e a validação da extensão num Chrome
  real.
