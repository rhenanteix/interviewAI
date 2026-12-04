import './sidepanel.css';
import { captureStart, captureStop } from '@interviewia/shared';
import { checkAudioConsent, registerAudioConsent } from './consent.js';

const CONSENT_KEY = 'interviewia_consent_v1';
const LAST_ANSWER_KEY = 'interviewia_last_answer_v1';

const btnConsentAccept = document.querySelector<HTMLButtonElement>('#btnConsentAccept')!;
const consentModal = document.getElementById('consentModal')!;
const consentErrorEl = document.querySelector<HTMLElement>('#consentError')!;
const app = document.getElementById('app')!;
const btnStart = document.querySelector<HTMLButtonElement>('#btnStart')!;
const btnStop = document.querySelector<HTMLButtonElement>('#btnStop')!;
const btnClear = document.querySelector<HTMLButtonElement>('#btnClear')!;
const statusEl = document.querySelector<HTMLElement>('#status')!;
const connectionEl = document.querySelector<HTMLElement>('#connectionState')!;
const transEl = document.querySelector<HTMLElement>('#transcript')!;
const partialEl = document.querySelector<HTMLElement>('#partialLine')!;
const tradEl = document.querySelector<HTMLElement>('#translation')!;
const levelFill = document.querySelector<HTMLElement>('#levelFill')!;
const levelValue = document.querySelector<HTMLElement>('#levelValue')!;
const latStt = document.querySelector<HTMLElement>('#latStt')!;
const latTrans = document.querySelector<HTMLElement>('#latTrans')!;
const latTotal = document.querySelector<HTMLElement>('#latTotal')!;
const sessionMetricsEl = document.getElementById('sessionMetrics')!;
const capturingIndicator = document.getElementById('capturingIndicator')!;
const demoBadge = document.getElementById('demoBadge')!;
const errorBox = document.getElementById('errorBox')!;
const reconnectChip = document.getElementById('reconnectChip')!;
const speakerNow = document.getElementById('speakerNow')!;
const suggestionEl = document.getElementById('suggestion')!;
const suggestionMetaEl = document.getElementById('suggestionMeta')!;
const btnCopySuggestion = document.querySelector<HTMLButtonElement>('#btnCopySuggestion')!;

let ativo = false;
let nivelAtual = 0;
let parcialTimeout: ReturnType<typeof setTimeout> | null = null;
let ultimoFalante: number | null = null;

// Última sugestão de resposta (evento 'answer' do /v1/stream). Fica em
// memória e em chrome.storage.local para sobreviver à reconexão do
// WebSocket e à reabertura do painel — reconectar nunca a apaga. Só o
// botão "Apagar dados locais" ou uma nova sugestão a substituem.
type Sugestao = { text: string; speaker?: number; latency_ms?: number; id?: number; lang?: string; sources?: Array<{ kind?: string; label?: string; quote?: string }>; coverage?: string; verified?: boolean; caution?: string };
let ultimaSugestao: Sugestao | null = null;

function mostrarSugestao(sugestao: Sugestao): void {
  ultimaSugestao = sugestao;
  suggestionEl.textContent = sugestao.text;
  suggestionEl.classList.add('has-answer');
  const partes: string[] = [];
  if (typeof sugestao.speaker === 'number') partes.push(`Pergunta de Pessoa ${sugestao.speaker + 1}`);
  if (typeof sugestao.latency_ms === 'number') partes.push(`${sugestao.latency_ms} ms`);
  if (sugestao.lang) partes.push(sugestao.lang);
  // Etapa 4 — fonte da sugestão: trecho do perfil que a fundamenta, ou
  // o aviso de que não há fonte no perfil (não verificada).
  if (sugestao.verified === false) partes.push('Não verificado no perfil');
  else if (sugestao.sources?.length) partes.push(`Fonte: ${sugestao.sources.map((s) => s.quote ?? s.label ?? '').filter(Boolean).join(' ')}`);
  if (sugestao.caution) partes.push(`cautela: ${sugestao.caution}`);
  suggestionMetaEl.textContent = partes.join(' · ');
  suggestionMetaEl.classList.toggle('escondido', partes.length === 0);
  btnCopySuggestion.classList.remove('escondido');
}

function limparSugestao(): void {
  ultimaSugestao = null;
  suggestionEl.textContent = 'Aguardando a primeira pergunta… A sugestão de resposta do servidor aparece aqui quando a captura estiver ativa.';
  suggestionEl.classList.remove('has-answer');
  suggestionMetaEl.textContent = '';
  suggestionMetaEl.classList.add('escondido');
  btnCopySuggestion.classList.add('escondido');
}

async function salvarSugestao(sugestao: Sugestao): Promise<void> {
  try {
    await chrome.storage.local.set({ [LAST_ANSWER_KEY]: sugestao });
  } catch {
    // Sem persistência, a sugestão continua visível nesta sessão.
  }
}

async function restaurarSugestao(): Promise<void> {
  try {
    const itens = await chrome.storage.local.get([LAST_ANSWER_KEY]);
    const salva = itens[LAST_ANSWER_KEY] as Sugestao | undefined;
    if (salva && typeof salva.text === 'string' && salva.text) mostrarSugestao(salva);
  } catch {
    // Sem sugestão salva: fica o placeholder.
  }
}

function api(mensagem: unknown): Promise<unknown> {
  return chrome.runtime.sendMessage(mensagem);
}

function status(texto: string): void {
  statusEl.textContent = texto;
}

function botoes(): void {
  btnStart.disabled = ativo;
  btnStop.disabled = !ativo;
}

function adiciona(el: HTMLElement, texto: string): void {
  const linha = document.createElement('div');
  linha.textContent = texto;
  el.prepend(linha);
}

function atualizarNivel(nivel: number): void {
  nivelAtual = nivel;
  const pct = Math.round(nivel * 1000);
  levelFill.style.width = `${Math.min(pct, 100)}%`;
  levelFill.style.background = pct > 60 ? '#ef4444' : pct > 30 ? '#f59e0b' : '#22c55e';
  levelValue.textContent = `${Math.min(pct, 100)}%`;
}

// Mensagens de erro claras: traduz códigos do servidor para algo acionável
// e explica o modo demo em vez de mostrar só o código.
function mensagemAmigavel(mensagem: string): string {
  if (/DEEPGRAM_NOT_CONFIGURED/i.test(mensagem)) {
    return 'Sem chave Deepgram configurada no servidor: a transcrição está em modo demo (simulada). Configure DEEPGRAM_API_KEY no backend para transcrição real.';
  }
  if (/LLM_NOT_CONFIGURED|ANTHROPIC/i.test(mensagem)) {
    return 'Sem chave Anthropic configurada no servidor: as respostas estão em modo demo (simuladas). Configure ANTHROPIC_API_KEY no backend para respostas reais.';
  }
  if (/CONSENT_REQUIRED/.test(mensagem)) {
    return 'O consentimento de captura não foi confirmado na API. Aceite a captura de áudio no painel da extensão (o aceite é registrado na API) e tente novamente.';
  }
  if (/LOGIN_REQUIRED|401/.test(mensagem)) {
    return 'Sua sessão expirou. Entre novamente no console web e tente de novo.';
  }
  if (/Falha ao (criar sessão|obter token)|Failed to fetch|NetworkError|ECONNREFUSED/i.test(mensagem)) {
    return 'Não foi possível falar com a API. Verifique se o backend está rodando (padrão: http://localhost:3001) e se a URL está certa nas opções da extensão.';
  }
  return mensagem;
}

function mostrarErro(mensagem: string): void {
  errorBox.textContent = mensagemAmigavel(mensagem);
  errorBox.classList.remove('escondido');
}

function limparErro(): void {
  errorBox.textContent = '';
  errorBox.classList.add('escondido');
}

function mostrarReconectando(mostrar: boolean): void {
  reconnectChip.classList.toggle('escondido', !mostrar);
}

function setConnectionState(state: string): void {
  connectionEl.className = 'chip ' + state;
  connectionEl.textContent = state.charAt(0).toUpperCase() + state.slice(1);
  // Estado de reconexão visível enquanto a captura está ativa.
  mostrarReconectando(ativo && (state === 'conectando' || state === 'erro'));
  switch (state) {
    case 'conectando': status('Conectando à API...'); break;
    case 'ouvindo': status('Ouvindo áudio da aba...'); break;
    case 'erro': status('Erro de conexão. Reconectando automaticamente...'); break;
    case 'pausado': status('Pausado.'); break;
    case 'disconnected': status('Desconectado.'); break;
  }
}

function atualizarLatencia(stt: number | null, trans: number | null, total: number | null): void {
  latStt.textContent = stt != null ? String(stt) : '—';
  latTrans.textContent = trans != null ? String(trans) : '—';
  latTotal.textContent = total != null ? String(total) : '—';
}

// Etapa 3 — relatório da sessão (evento `session_metrics`): p50/p95,
// falhas, reconexões e áudio perdido. Só números e códigos — o relatório
// não traz transcrição, tradução ou áudio.
function mostrarMetricasSessao(mensagem: unknown): void {
  const m = (mensagem as { metrics?: { metrics?: Record<string, unknown> } }).metrics?.metrics as
    | { turns?: number; stt?: { p50?: number }; translation?: { p50?: number }; answer?: { p50?: number }; total?: { p50?: number }; reconnects?: number; audioLostBytes?: number; failures?: Record<string, number>; demo?: boolean }
    | undefined;
  if (!m) return;
  const falhas = Object.entries(m.failures ?? {}).map(([c, n]) => `${c}=${n}`).join(', ') || 'nenhuma';
  sessionMetricsEl.textContent =
    `Sessão: ${m.turns ?? 0} turnos · p50 STT ${m.stt?.p50 ?? '—'} ms · tradução ${m.translation?.p50 ?? '—'} ms · resposta ${m.answer?.p50 ?? '—'} ms · total ${m.total?.p50 ?? '—'} ms · reconexões ${m.reconnects ?? 0} · áudio perdido ${m.audioLostBytes ?? 0} bytes · falhas: ${falhas}` +
    (m.demo ? ' · modo demo: latências simuladas, não valem como reais.' : '');
  sessionMetricsEl.classList.remove('escondido');
}

function mostrarCapturando(mostrar: boolean): void {
  capturingIndicator.classList.toggle('escondido', !mostrar);
}

// Falante (diarização): o servidor pode enviar `speaker` (índice, 0-based)
// ou `speakers` (lista). Quando vier, mostra "Pessoa 1/2" e prefixa as linhas.
function rotuloFalante(mensagem: unknown): string | null {
  const m = mensagem as { speaker?: unknown; speakers?: unknown };
  const indice = typeof m.speaker === 'number' ? m.speaker : Array.isArray(m.speakers) && typeof m.speakers[0] === 'number' ? m.speakers[0] : null;
  if (indice === null) return null;
  ultimoFalante = indice;
  return `Pessoa ${indice + 1}`;
}

function atualizarFalanteAtual(rotulo: string | null): void {
  if (!rotulo) return;
  speakerNow.textContent = `Falante atual: ${rotulo}`;
  speakerNow.classList.remove('escondido');
}

async function consentimentoDado(): Promise<boolean> {
  const itens = await chrome.storage.local.get([CONSENT_KEY]);
  return itens[CONSENT_KEY] === true;
}

async function gravarConsentimento(): Promise<void> {
  await chrome.storage.local.set({ [CONSENT_KEY]: true });
}

function limparDadosLocais(): void {
  chrome.storage.local.remove(['apiUrl', 'apiToken', 'sourceLang', 'targetLang', CONSENT_KEY, LAST_ANSWER_KEY]).catch(() => {});
  localStorage.clear();
  limparErro();
  limparSugestao();
  status('Dados locais apagados.');
}

async function verificarModoDemo(): Promise<void> {
  try {
    const itens = await chrome.storage.local.get(['apiUrl']);
    const apiUrl = String(itens.apiUrl ?? 'http://localhost:3001');
    const res = await fetch(`${apiUrl}/health`, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return;
    const data = (await res.json()) as { mode?: string };
    if (data.mode === 'demo') {
      demoBadge.classList.remove('escondido');
    } else {
      demoBadge.classList.add('escondido');
    }
  } catch {
    // API fora do ar: o erro aparece ao tentar iniciar a captura.
    demoBadge.classList.add('escondido');
  }
}

btnConsentAccept.addEventListener('click', async () => {
  // O aceite local sozinho não basta (Etapa 2 do piloto): ele precisa
  // ser registrado na API. Sem o registro, o modal fica aberto e a
  // captura continua bloqueada.
  consentErrorEl.textContent = '';
  consentErrorEl.classList.add('escondido');
  const registered = await registerAudioConsent();
  if (!registered.ok) {
    consentErrorEl.textContent = registered.message ?? 'Não foi possível registrar o consentimento na API.';
    consentErrorEl.classList.remove('escondido');
    return;
  }
  await gravarConsentimento();
  consentModal.style.display = 'none';
  app.style.display = '';
  botoes();
  setConnectionState('disconnected');
});

btnStart.addEventListener('click', async () => {
  const dado = await consentimentoDado();
  if (!dado) {
    consentModal.style.display = 'flex';
    app.style.display = 'none';
    return;
  }
  limparErro();
  // Confirmação na API antes de qualquer tabCapture (Etapa 2): o
  // booleano local sozinho não basta.
  const confirmed = await checkAudioConsent();
  if (!confirmed.ok) {
    mostrarErro(confirmed.message);
    if (confirmed.reason === 'not-granted' || confirmed.reason === 'stale-version') {
      consentModal.style.display = 'flex';
      app.style.display = 'none';
    }
    return;
  }
  const abas = await chrome.tabs.query({ active: true, currentWindow: true });
  const tabId = abas[0]?.id;
  if (tabId === undefined) {
    mostrarErro('Nenhuma aba ativa.');
    return;
  }
  await api({ type: 'capture.start', tabId });
  ativo = true;
  botoes();
  mostrarCapturando(true);
  status('Iniciando captura...');
  void verificarModoDemo();
});

btnStop.addEventListener('click', async () => {
  const abas = await chrome.tabs.query({ active: true, currentWindow: true });
  const tabId = abas[0]?.id;
  if (tabId === undefined) return;
  await api({ type: 'capture.stop' });
  ativo = false;
  botoes();
  mostrarCapturando(false);
  status('Captura parada.');
  atualizarNivel(0);
  setConnectionState('disconnected');
  atualizarLatencia(null, null, null);
  if (parcialTimeout) clearTimeout(parcialTimeout);
  partialEl.textContent = '';
  partialEl.style.display = 'none';
  limparErro();
  ultimoFalante = null;
  speakerNow.classList.add('escondido');
  // A sugestão de resposta NÃO é apagada ao parar: ela pertence ao último
  // turno e sobrevive a paradas e reconexões; só "Apagar dados locais"
  // ou uma nova sugestão a substituem.
});

btnClear.addEventListener('click', () => {
  limparDadosLocais();
});

btnCopySuggestion.addEventListener('click', async () => {
  if (!ultimaSugestao) return;
  try {
    await navigator.clipboard.writeText(ultimaSugestao.text);
    status('Sugestão copiada.');
  } catch {
    status('Não foi possível copiar a sugestão.');
  }
});

chrome.runtime.onMessage.addListener((mensagem: unknown) => {
  if ((mensagem as { type?: string }).type === 'status') {
    status(String((mensagem as { text?: unknown }).text));
    return true;
  }
  if ((mensagem as { type?: string }).type === 'extension.error') {
    mostrarErro(String((mensagem as { message?: unknown }).message ?? 'Erro na extensão.'));
    setConnectionState('erro');
    return true;
  }
  if ((mensagem as { type?: string }).type === 'error') {
    const m = mensagem as { code?: string; message?: string; text?: string };
    mostrarErro(m.message || m.code || m.text || 'Erro do servidor.');
    setConnectionState('erro');
    return true;
  }
  if ((mensagem as { type?: string }).type === 'audio.level') {
    atualizarNivel((mensagem as { level?: number }).level ?? 0);
    return true;
  }
  if ((mensagem as { type?: string }).type === 'connection.state') {
    setConnectionState((mensagem as { state?: string }).state ?? 'disconnected');
    return true;
  }
  if ((mensagem as { type?: string }).type === 'partial') {
    const m = mensagem as { text?: string; lang?: string };
    if (m.text) {
      const rotulo = rotuloFalante(mensagem);
      atualizarFalanteAtual(rotulo);
      partialEl.textContent = rotulo ? `${rotulo}: ${m.text}` : m.text;
      partialEl.style.display = 'block';
      if (parcialTimeout) clearTimeout(parcialTimeout);
      parcialTimeout = setTimeout(() => {
        partialEl.textContent = '';
        partialEl.style.display = 'none';
      }, 3000);
    }
    return true;
  }
  if ((mensagem as { type?: string }).type === 'final') {
    const m = mensagem as { text?: string; lang?: string; sttLatency_ms?: number };
    if (m.text) {
      if (parcialTimeout) clearTimeout(parcialTimeout);
      partialEl.textContent = '';
      partialEl.style.display = 'none';
      const rotulo = rotuloFalante(mensagem);
      atualizarFalanteAtual(rotulo);
      adiciona(transEl, rotulo ? `${rotulo}: ${m.text}` : m.text);
      if (typeof m.sttLatency_ms === 'number') {
        atualizarLatencia(m.sttLatency_ms, null, null);
      }
    }
    return true;
  }
  if ((mensagem as { type?: string }).type === 'translated') {
    const m = mensagem as { original?: string; translated?: string; sttLatency_ms?: number; translationLatency_ms?: number; totalLatency_ms?: number };
    if (m.translated) {
      const rotulo = rotuloFalante(mensagem) ?? (ultimoFalante !== null ? `Pessoa ${ultimoFalante + 1}` : null);
      adiciona(tradEl, rotulo ? `${rotulo}: ${m.translated}` : m.translated);
    }
    if (typeof m.sttLatency_ms === 'number' || typeof m.translationLatency_ms === 'number' || typeof m.totalLatency_ms === 'number') {
      atualizarLatencia(
        m.sttLatency_ms ?? null,
        m.translationLatency_ms ?? null,
        m.totalLatency_ms ?? null,
      );
    }
    return true;
  }
  if ((mensagem as { type?: string }).type === 'session_metrics') {
    mostrarMetricasSessao(mensagem);
    return true;
  }
  if ((mensagem as { type?: string }).type === 'answer') {
    // Sugestão de resposta (Fase 4): evento 'answer' do /v1/stream, no
    // mesmo formato do console web. Exibe na área dedicada; a sugestão
    // anterior é substituída, nunca apagada por reconexão — o offscreen
    // reconecta sozinho e este painel não limpa a área nesse caso.
    const m = mensagem as { text?: string; id?: number; latency_ms?: number; speaker?: number; lang?: string; sources?: Array<{ kind?: string; label?: string; quote?: string }>; coverage?: string; verified?: boolean; caution?: string };
    if (m.text) {
      const rotulo = rotuloFalante(mensagem);
      atualizarFalanteAtual(rotulo);
      const sugestao: Sugestao = {
        text: m.text,
        ...(typeof m.speaker === 'number' ? { speaker: m.speaker } : {}),
        ...(typeof m.latency_ms === 'number' ? { latency_ms: m.latency_ms } : {}),
        ...(typeof m.id === 'number' ? { id: m.id } : {}),
        ...(typeof m.lang === 'string' ? { lang: m.lang } : {}),
        ...(Array.isArray(m.sources) ? { sources: m.sources } : {}),
        ...(typeof m.coverage === 'string' ? { coverage: m.coverage } : {}),
        ...(typeof m.verified === 'boolean' ? { verified: m.verified } : {}),
        ...(typeof m.caution === 'string' ? { caution: m.caution } : {}),
      };
      mostrarSugestao(sugestao);
      void salvarSugestao(sugestao);
    }
    return true;
  }
  return false;
});

(async () => {
  const dado = await consentimentoDado();
  if (dado) {
    consentModal.style.display = 'none';
    app.style.display = '';
    botoes();
    setConnectionState('disconnected');
    // Verificação em segundo plano: se a API diz que não há aceite
    // válido, reabre o modal para aceitar de novo (o booleano local
    // sozinho não basta). Sem token, ou com a API fora do ar, o bloqueio
    // acontece no Iniciar, com mensagem clara.
    void checkAudioConsent()
      .then((check) => {
        if (!check.ok && (check.reason === 'not-granted' || check.reason === 'stale-version')) {
          consentModal.style.display = 'flex';
          app.style.display = 'none';
        }
      })
      .catch(() => {});
  } else {
    consentModal.style.display = 'flex';
    app.style.display = 'none';
  }
  // A última sugestão sobrevive à reabertura do painel (e à reconexão):
  // só "Apagar dados locais" a remove.
  await restaurarSugestao();
  void verificarModoDemo();
})();
