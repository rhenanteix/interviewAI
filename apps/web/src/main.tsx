import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@interviewia/ui/components.css';
import './style.css';
import { Badge, Button, Card, CardDescription, CardHeader, CardTitle, Eyebrow, Field, Input, Select, Textarea } from '@interviewia/ui';
import {
  AudioLines,
  Globe,
  History,
  LayoutDashboard,
  LogOut,
  Mic,
  Play,
  Radio,
  ShieldCheck,
  Square,
  UserRound,
} from 'lucide-react';
import { AudioLab } from './audio-lab';
import { AuthGate } from './auth';
import { StreamingStudio } from './streaming';
import { HistoryView } from './history';
import { ProfilesView } from './profiles';
import { Dashboard } from './components/dashboard';
import { PlanPrivacyView } from './components/settings';
import { CURRENT_POLICY_VERSION, ensureAudioConsent, grantAudioConsent, hasValidAudioConsent } from './api';
import {
  getCapabilities,
  getUsageSummary,
  isDemoCapabilities,
  listPlans,
  listSessions,
  TARGET_LANG_KEY,
  type PlanInfo,
  type SessionItem,
  type UsageSummary,
} from './platform';

type Event = { type: string; text?: string; state?: string; latency_ms?: number; code?: string; demo?: boolean; sources?: Array<{ kind?: string; label?: string; quote?: string }>; coverage?: string; verified?: boolean; caution?: string };
type Entry = { at: string; heard: string; translation: string; answer: string };
type View = 'dashboard' | 'live' | 'streaming' | 'audio' | 'history' | 'profile' | 'settings';
const KEY = 'copilot-local-history';
const TARGETS = ['pt-BR', 'en', 'es'] as const;

const NAV: Array<{ id: View; label: string; icon: React.ReactNode }> = [
  { id: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard size={18} aria-hidden /> },
  { id: 'live', label: 'Ao vivo', icon: <Radio size={18} aria-hidden /> },
  { id: 'streaming', label: 'Streaming Deepgram', icon: <AudioLines size={18} aria-hidden /> },
  { id: 'audio', label: 'Estúdio de áudio', icon: <Mic size={18} aria-hidden /> },
  { id: 'history', label: 'Histórico', icon: <History size={18} aria-hidden /> },
  { id: 'profile', label: 'Perfil e contexto', icon: <UserRound size={18} aria-hidden /> },
  { id: 'settings', label: 'Plano e privacidade', icon: <ShieldCheck size={18} aria-hidden /> },
];

const VIEW_HEADING: Record<Exclude<View, 'dashboard' | 'settings'>, { eyebrow: string; title: string; description: string }> = {
  live: {
    eyebrow: 'Copilot multilíngue · Ao vivo',
    title: 'Converse sem fronteiras.',
    description: 'Transcrição, tradução e sugestão de resposta na mesma tela — com as fontes do seu perfil.',
  },
  streaming: {
    eyebrow: 'Streaming PCM16 · Deepgram Nova-3',
    title: 'Transcrição de áudio em tempo real.',
    description: 'Capture o microfone ou o áudio compartilhado de uma aba, com métricas da sessão.',
  },
  audio: {
    eyebrow: 'InterviewIA · Audio Studio',
    title: 'Seu áudio, no controle.',
    description: 'Teste o microfone e os recursos de processamento de áudio do navegador antes de entrar em uma reunião.',
  },
  history: {
    eyebrow: 'Sessões registradas',
    title: 'Histórico de sessões.',
    description: 'Sessões do servidor e registros locais, com busca, exportação e exclusão.',
  },
  profile: {
    eyebrow: 'Contexto profissional',
    title: 'Perfil, CV e documentos.',
    description: 'O perfil ativo e os documentos alimentam as sugestões com fatos verificáveis.',
  },
};

const CAUTION_LABELS: Record<'strict' | 'balanced' | 'loose', string> = {
  strict: 'Estrita — sem cobertura, diz que não tem a informação no perfil',
  balanced: 'Equilibrada — sem cobertura, resposta genérica marcada como não verificada',
  loose: 'Solta — sem cobertura, resposta genérica (nunca inventa fatos)',
};

function App() {
  const ws = useRef<WebSocket | null>(null);
  const recognition = useRef<any>(null);
  const autoStartRef = useRef(false);
  const [state, setState] = useState('Desconectado');
  const [mode, setMode] = useState<'assist' | 'translate'>('assist');
  const [text, setText] = useState('');
  const [heard, setHeard] = useState('');
  const [translation, setTranslation] = useState('');
  const [answer, setAnswer] = useState('');
  const [latency, setLatency] = useState<number | null>(null);
  const [turnCount, setTurnCount] = useState(0);
  const [target, setTarget] = useState<'pt-BR' | 'en' | 'es'>(() => {
    const saved = localStorage.getItem(TARGET_LANG_KEY);
    return (TARGETS as readonly string[]).includes(saved || '') ? (saved as 'pt-BR' | 'en' | 'es') : 'pt-BR';
  });
  const [context, setContext] = useState(localStorage.getItem('copilot-context') || '');
  const [history, setHistory] = useState<Entry[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(KEY) || '[]');
    } catch {
      return [];
    }
  });
  const [view, setView] = useState<View>('dashboard');
  const [demo, setDemo] = useState(true);
  const [speech, setSpeech] = useState(false);
  const [answerSources, setAnswerSources] = useState<Array<{ quote?: string; label?: string }>>([]);
  const [answerVerified, setAnswerVerified] = useState<boolean | null>(null);
  const [caution, setCaution] = useState<'strict' | 'balanced' | 'loose'>('strict');
  // Gate de consentimento (piloto, Etapa 2): null = ainda não verificado.
  const [consent, setConsent] = useState<boolean | null>(null);
  const [consentBusy, setConsentBusy] = useState(false);

  // Dashboard: plano, uso do mês e últimas sessões.
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [plans, setPlans] = useState<PlanInfo[]>([]);
  const [recentSessions, setRecentSessions] = useState<SessionItem[]>([]);
  const [dashLoading, setDashLoading] = useState(true);
  const [dashError, setDashError] = useState('');

  const loadDashboard = useCallback(async () => {
    setDashLoading(true);
    setDashError('');
    try {
      const [u, p, s] = await Promise.all([getUsageSummary(), listPlans(), listSessions()]);
      setUsage(u);
      setPlans(p);
      setRecentSessions(s.slice(0, 5));
    } catch (e) {
      setDashError(e instanceof Error ? e.message : 'Não foi possível carregar o dashboard.');
    } finally {
      setDashLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  // Selo de modo demo: consulta as capacidades do backend (sem chave
  // Anthropic/Deepgram, llm/stt voltam 'mock'). O evento de status do
  // WebSocket continua podendo atualizar o selo durante a sessão.
  useEffect(() => {
    void getCapabilities().then((caps) => {
      if (caps) setDemo(isDemoCapabilities(caps));
    });
  }, []);

  const checkConsent = useCallback(async () => {
    try {
      setConsent(await hasValidAudioConsent());
    } catch {
      setConsent(false);
    }
  }, []);

  useEffect(() => {
    if (view === 'live') void checkConsent();
  }, [view, checkConsent]);

  // Início em 1 clique a partir do dashboard: o clique já é o gesto do
  // usuário, então a sessão pode iniciar direto na tela ao vivo.
  useEffect(() => {
    if (view === 'live' && autoStartRef.current) {
      autoStartRef.current = false;
      void connect();
    }
    // connect é estável o bastante para este efeito (usa refs + estado atual).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  function startFromDashboard() {
    autoStartRef.current = true;
    setView('live');
  }

  async function acceptConsent() {
    setConsentBusy(true);
    const ok = await grantAudioConsent();
    setConsentBusy(false);
    if (ok) {
      setConsent(true);
      setState('Consentimento registrado. Inicie a sessão.');
    } else {
      setState('Não foi possível registrar o consentimento. Verifique se a API está rodando.');
    }
  }

  function persist(entry: Entry) {
    setHistory((prev) => {
      const next = [entry, ...prev].slice(0, 100);
      localStorage.setItem(KEY, JSON.stringify(next));
      return next;
    });
  }

  async function connect() {
    try {
      // Gate de consentimento: verifica na API antes de qualquer captura
      // — sem aceite válido, nada é capturado (o servidor também barra
      // com 403 CONSENT_REQUIRED).
      await ensureAudioConsent();
      setConsent(true);
      const api = import.meta.env.VITE_API_URL || 'http://localhost:3001';
      const res = await fetch(`${api}/v1/ws-ticket`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${localStorage.getItem('interviewia-token') || ''}` },
      });
      if (!res.ok) throw Error('Faça login no Streaming Deepgram antes de iniciar a sessão.');
      const { ticket } = await res.json();
      const s = new WebSocket(`${api.replace(/^http/, 'ws')}/v1/realtime?ticket=${encodeURIComponent(ticket)}`);
      ws.current = s;
      setTurnCount(0);
      // O contexto é lido do localStorage no momento da conexão, para que um
      // perfil selecionado em "Perfil e contexto" valha sem recarregar a página.
      s.onopen = () =>
        s.send(
          JSON.stringify({
            type: 'start',
            mode,
            source: 'mic',
            context: localStorage.getItem('copilot-context') || '',
            target_lang: target,
            caution,
          }),
        );
      s.onmessage = (e) => {
        const d: Event = JSON.parse(e.data);
        if (d.type === 'status') {
          setState(d.state || 'Conectado');
          setDemo(Boolean(d.demo));
        }
        if (d.type === 'heard') setHeard(d.text || '');
        if (d.type === 'translation') setTranslation(d.text || '');
        if (d.type === 'answer') {
          setAnswer(d.text || '');
          setLatency(d.latency_ms ?? null);
          setTurnCount((n) => n + 1);

          setAnswerSources(Array.isArray(d.sources) ? d.sources : []);
          setAnswerVerified(typeof d.verified === 'boolean' ? d.verified : null);
        }
        if (d.type === 'error') setState(`Erro: ${d.code}`);
      };
      s.onclose = () => {
        setState('Desconectado');
        recognition.current?.stop();
        setSpeech(false);
      };
    } catch (e) {
      if (e instanceof Error && e.message === 'CONSENT_REQUIRED') {
        setConsent(false);
        setState('Você ainda não aceitou a política atual de captura de áudio. Aceite-a acima antes de iniciar a sessão.');
      } else {
        setState(String(e));
      }
    }
  }

  function submit(value = text) {
    if (!value.trim() || ws.current?.readyState !== 1) return;
    setAnswer('');
    setTranslation('');
    ws.current.send(JSON.stringify({ type: 'text', text: value }));
    setText('');
  }

  function disconnect() {
    recognition.current?.stop();
    setSpeech(false);
    ws.current?.send(JSON.stringify({ type: 'stop' }));
    ws.current?.close();
    ws.current = null;
    setState('Desconectado');
  }

  function toggleMic() {
    if (speech) {
      recognition.current?.stop();
      setSpeech(false);
      return;
    }
    const Speech = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!Speech) {
      alert('Reconhecimento de fala indisponível neste navegador. Experimente Chrome ou Edge.');
      return;
    }
    const r = new Speech();
    recognition.current = r;
    r.lang = 'en-US';
    r.continuous = true;
    r.interimResults = false;
    r.onresult = (e: any) => {
      for (let i = e.resultIndex; i < e.results.length; i++)
        if (e.results[i].isFinal) submit(e.results[i][0].transcript);
    };
    r.onerror = () => setSpeech(false);
    r.onend = () => setSpeech(false);
    r.start();
    setSpeech(true);
  }

  function exportHistory() {
    const blob = new Blob([JSON.stringify(history, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'interviewia-history.json';
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const demoBadge = demo ? (
    <Badge tone="warning">IA demonstrativa ou não configurada</Badge>
  ) : (
    <Badge tone="success">IA configurada</Badge>
  );
  const listening = state === 'listening';
  const heading = view === 'live' || view === 'streaming' || view === 'audio' || view === 'history' || view === 'profile'
    ? VIEW_HEADING[view]
    : null;

  return (
    <div className="console-shell">
      <aside className="console-sidebar">
        <div className="console-brand">
          InterviewIA
          <small>WORKSPACE</small>
        </div>
        <nav className="console-nav" aria-label="Console">
          <a className="console-nav__item" href="/">
            <Globe size={18} aria-hidden /> Site público
          </a>
          {NAV.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`console-nav__item${view === item.id ? ' console-nav__item--active' : ''}`}
              aria-current={view === item.id ? 'page' : undefined}
              onClick={() => setView(item.id)}
            >
              {item.icon} {item.label}
            </button>
          ))}
        </nav>
        <div className="console-sidebar__bottom">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              localStorage.removeItem('interviewia-token');
              localStorage.removeItem('interviewia-refresh');
              location.assign('/app/');
            }}
          >
            <LogOut size={15} aria-hidden /> Sair da conta
          </Button>
          <p>INTERVIEWIA · WORKSPACE</p>
        </div>
      </aside>
      <main className="console-main">
        {view === 'dashboard' ? (
          <Dashboard
            usage={usage}
            plans={plans}
            recentSessions={recentSessions}
            loading={dashLoading}
            error={dashError}
            onStartSession={startFromDashboard}
            onNavigate={(v) => setView(v)}
          />
        ) : view === 'settings' ? (
          <PlanPrivacyView />
        ) : (
          <>
            <header className="page-header">
              <div>
                <Eyebrow>{heading?.eyebrow}</Eyebrow>
                <h1>{heading?.title}</h1>
                <p>{heading?.description}</p>
              </div>
              {demoBadge}
            </header>

            {view === 'streaming' ? (
              <StreamingStudio />
            ) : view === 'audio' ? (
              <AudioLab />
            ) : view === 'profile' ? (
              <>
                <ProfilesView />
                <Card style={{ marginTop: 20 }}>
                  <CardHeader>
                    <CardTitle>Currículo, vaga e fatos verificáveis</CardTitle>
                    <CardDescription>
                      Insira apenas dados que você autoriza enviar ao provedor de IA. Este perfil fica salvo
                      localmente neste navegador.
                    </CardDescription>
                  </CardHeader>
                  <Field label="Contexto avulso" hint="Alterações entram em vigor na próxima sessão.">
                    <Textarea
                      style={{ minHeight: 200 }}
                      value={context}
                      onChange={(e) => {
                        setContext(e.target.value);
                        localStorage.setItem('copilot-context', e.target.value);
                      }}
                      placeholder="Cole aqui seu currículo, portfólio e a descrição da vaga"
                    />
                  </Field>
                </Card>
              </>
            ) : view === 'history' ? (
              <>
                <HistoryView />
                <Card style={{ marginTop: 20 }}>
                  <CardHeader>
                    <CardTitle>Registros locais</CardTitle>
                    <CardDescription>
                      Turnos salvos neste navegador durante as sessões ao vivo (o servidor guarda as sessões acima).
                    </CardDescription>
                  </CardHeader>
                  <div className="card-actions">
                    <Button variant="secondary" size="sm" onClick={exportHistory}>
                      Exportar JSON
                    </Button>
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={() => {
                        localStorage.removeItem(KEY);
                        setHistory([]);
                      }}
                    >
                      Excluir tudo
                    </Button>
                  </div>
                  {history.length === 0 ? (
                    <p className="muted" style={{ marginTop: 16 }}>
                      Nenhum registro local. Use “Salvar turno localmente” durante uma sessão ao vivo.
                    </p>
                  ) : (
                    history.map((h, i) => (
                      <article key={i} className="turn">
                        <small className="muted">{h.at}</small>
                        <p>
                          <b>Ouvido:</b> {h.heard}
                        </p>
                        <p>
                          <b>Tradução:</b> {h.translation}
                        </p>
                        <p>
                          <b>Resposta:</b> {h.answer}
                        </p>
                      </article>
                    ))
                  )}
                </Card>
              </>
            ) : (
              <>
                {consent === false && (
                  <div className="consent-banner" role="alert">
                    <ShieldCheck size={20} aria-hidden />
                    <p>
                      Para capturar áudio, aceite a política atual (v{CURRENT_POLICY_VERSION}). Sem aceite, a sessão
                      não inicia — a captura só começa com consentimento válido.
                    </p>
                    <Button size="sm" disabled={consentBusy} onClick={() => void acceptConsent()}>
                      Aceitar captura de áudio
                    </Button>
                  </div>
                )}
                <Card className="live-toolbar" flat>
                  <Field label="Modo de sessão">
                    <Select
                      value={mode}
                      onChange={(e) => setMode(e.target.value as 'assist' | 'translate')}
                      disabled={listening}
                    >
                      <option value="assist">Tradução + sugestão</option>
                      <option value="translate">Somente tradução</option>
                    </Select>
                  </Field>
                  <Field label="Cautela da resposta" hint={CAUTION_LABELS[caution]}>
                    <Select
                      value={caution}
                      disabled={listening}
                      onChange={(e) => setCaution(e.target.value as 'strict' | 'balanced' | 'loose')}
                    >
                      <option value="strict">Estrita (padrão seguro)</option>
                      <option value="balanced">Equilibrada</option>
                      <option value="loose">Solta</option>
                    </Select>
                  </Field>
                  <Field label="Idioma de destino">
                    <Select
                      value={target}
                      disabled={listening}
                      onChange={(e) => setTarget(e.target.value as 'pt-BR' | 'en' | 'es')}
                    >
                      <option value="pt-BR">Português (Brasil)</option>
                      <option value="en">English</option>
                      <option value="es">Español</option>
                    </Select>
                  </Field>
                  <span className="live-status">
                    <span className={`dot${listening ? '' : ' dot--idle'}`} />
                    {state}
                  </span>
                  {listening ? (
                    <Button variant="secondary" onClick={disconnect}>
                      <Square size={15} aria-hidden /> Encerrar sessão
                    </Button>
                  ) : (
                    <Button onClick={() => void connect()}>
                      <Play size={15} aria-hidden /> Iniciar sessão
                    </Button>
                  )}
                </Card>

                <div className="live-panels">
                  <Card className="live-panel">
                    <CardHeader>
                      <Eyebrow>01 / Transcrição</Eyebrow>
                      <CardTitle>O que foi dito</CardTitle>
                    </CardHeader>
                    <div className="live-panel__content">{heard || <span className="muted">O texto recebido aparecerá aqui.</span>}</div>
                  </Card>
                  <Card className="live-panel">
                    <CardHeader>
                      <Eyebrow>02 / Tradução</Eyebrow>
                      <CardTitle>Tradução</CardTitle>
                    </CardHeader>
                    <div className="live-panel__content">{translation || <span className="muted">A tradução aparecerá aqui.</span>}</div>
                  </Card>
                  <Card className="live-panel live-panel--answer">
                    <CardHeader>
                      <Eyebrow>03 / Assistente</Eyebrow>
                      <CardTitle>Sugestão de resposta</CardTitle>
                      <CardDescription>
                        Cautela: <strong>{CAUTION_LABELS[caution]}</strong>
                      </CardDescription>
                    </CardHeader>
                    <div className="live-panel__content">{answer || <span className="muted">Inicie uma sessão e envie uma frase.</span>}</div>
                    {answer && answerVerified === false && (
                      <ul className="sources sources--unverified">
                        <li>Não verificado no perfil — nenhuma fonte do contexto cobre esta pergunta.</li>
                      </ul>
                    )}
                    {answer && answerVerified !== false && answerSources.length > 0 && (
                      <ul className="sources sources--verified">
                        {answerSources.map((s, i) => (
                          <li key={i}>
                            <strong>Fonte:</strong> {s.quote || s.label}
                          </li>
                        ))}
                      </ul>
                    )}
                    <div className="live-panel__footer">
                      <span>
                        {turnCount > 0 ? `Turno ${turnCount} · ` : ''}
                        {latency !== null ? `Processamento: ${latency} ms` : 'Sem latência medida ainda'}
                      </span>
                      <Button variant="secondary" size="sm" disabled={!answer} onClick={() => void navigator.clipboard.writeText(answer)}>
                        Copiar sugestão
                      </Button>
                    </div>
                  </Card>
                </div>

                <Card className="composer">
                  <CardHeader>
                    <CardTitle>Entrada de fala ou texto</CardTitle>
                  </CardHeader>
                  <div className="composer__row">
                    <Input
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && submit()}
                      placeholder="Ex.: Tell me about your experience with microservices"
                      aria-label="Frase para processar"
                    />
                    <Button disabled={!listening} onClick={() => submit()}>
                      Processar
                    </Button>
                    <Button variant="secondary" disabled={!listening} onClick={toggleMic}>
                      <Mic size={15} aria-hidden /> {speech ? 'Parar mic' : 'Microfone'}
                    </Button>
                  </div>
                  <div className="composer__actions">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={!heard}
                      onClick={() => persist({ at: new Date().toISOString(), heard, translation, answer })}
                    >
                      Salvar turno localmente
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={!heard}
                      onClick={() => ws.current?.send(JSON.stringify({ type: 'control', action: 'regenerate' }))}
                    >
                      Regenerar
                    </Button>
                  </div>
                  <p className="composer__note">
                    O microfone usa reconhecimento de fala do navegador, sujeito à disponibilidade e às políticas do
                    navegador. Não captura áudio de reuniões ou de outras abas. Sem chave Anthropic, a IA é simulada.
                    Solicite consentimento antes de transcrever terceiros.
                  </p>
                </Card>
              </>
            )}
          </>
        )}
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AuthGate>
      <App />
    </AuthGate>
  </React.StrictMode>,
);
