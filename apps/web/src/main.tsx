import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';
import { AudioLab } from './audio-lab';
import { AuthGate } from './auth';
import { StreamingStudio } from './streaming';
import { HistoryView } from './history';
import { ProfilesView } from './profiles';
import { getCapabilities, isDemoCapabilities, TARGET_LANG_KEY } from './platform';

type Event = { type: string; text?: string; state?: string; latency_ms?: number; code?: string; demo?: boolean; sources?: Array<{ kind?: string; label?: string; quote?: string }>; coverage?: string; verified?: boolean; caution?: string };
type Entry = { at: string; heard: string; translation: string; answer: string };
const KEY = 'copilot-local-history';
const TARGETS = ['pt-BR', 'en', 'es'] as const;

function App() {
  const ws = useRef<WebSocket | null>(null);
  const recognition = useRef<any>(null);
  const [state, setState] = useState('Desconectado');
  const [mode, setMode] = useState<'assist' | 'translate'>('assist');
  const [text, setText] = useState('');
  const [heard, setHeard] = useState('');
  const [translation, setTranslation] = useState('');
  const [answer, setAnswer] = useState('');
  const [latency, setLatency] = useState<number | null>(null);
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
  const [view, setView] = useState('streaming');
  const [demo, setDemo] = useState(true);
  const [speech, setSpeech] = useState(false);
  // Etapa 4 — fontes da última sugestão e nível de cautela da sessão.
  const [answerSources, setAnswerSources] = useState<Array<{ quote?: string; label?: string }>>([]);
  const [answerVerified, setAnswerVerified] = useState<boolean | null>(null);
  const [caution, setCaution] = useState<'strict' | 'balanced' | 'loose'>('strict');

  // Selo de modo demo: consulta as capacidades do backend (sem chave
  // Anthropic/Deepgram, llm/stt voltam 'mock'). O evento de status do
  // WebSocket continua podendo atualizar o selo durante a sessão.
  useEffect(() => {
    void getCapabilities().then((caps) => {
      if (caps) setDemo(isDemoCapabilities(caps));
    });
  }, []);

  function persist(entry: Entry) {
    setHistory((prev) => {
      const next = [entry, ...prev].slice(0, 100);
      localStorage.setItem(KEY, JSON.stringify(next));
      return next;
    });
  }

  async function connect() {
    try {
      const api = import.meta.env.VITE_API_URL || 'http://localhost:3001';
      const res = await fetch(`${api}/v1/ws-ticket`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${localStorage.getItem('interviewia-token') || ''}` },
      });
      if (!res.ok) throw Error('Faça login no Streaming Deepgram antes de iniciar a sessão.');
      const { ticket } = await res.json();
      const s = new WebSocket(`${api.replace(/^http/, 'ws')}/v1/realtime?ticket=${encodeURIComponent(ticket)}`);
      ws.current = s;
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
      setState(String(e));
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
    a.download = 'copilot-history.json';
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const demoBadge = <span className="demo">{demo ? 'IA DEMONSTRATIVA OU NÃO CONFIGURADA' : 'IA CONFIGURADA'}</span>;

  return (
    <div className="shell">
      <aside>
        <div className="brand">
          ◉ <b>InterviewIA</b>
          <small>WORKSPACE</small>
        </div>
        <nav>
          <div onClick={() => (window.location.href = '/')}>✦ &nbsp; Site público ↗</div>
          <div className={view === 'streaming' ? 'active' : ''} onClick={() => setView('streaming')}>
            ◉ &nbsp; Streaming Deepgram
          </div>
          <div className={view === 'audio' ? 'active' : ''} onClick={() => setView('audio')}>
            ♫ &nbsp; Estúdio de áudio
          </div>
          <div className={view === 'live' ? 'active' : ''} onClick={() => setView('live')}>
            ◉ &nbsp; Ao vivo
          </div>
          <div className={view === 'history' ? 'active' : ''} onClick={() => setView('history')}>
            ◷ &nbsp; Histórico
          </div>
          <div className={view === 'profile' ? 'active' : ''} onClick={() => setView('profile')}>
            ♧ &nbsp; Perfil e contexto
          </div>
        </nav>
        <div className="aside-bottom">
          <button
            className="logout"
            onClick={() => {
              localStorage.removeItem('interviewia-token');
              localStorage.removeItem('interviewia-refresh');
              location.assign('/app/');
            }}
          >
            Sair da conta ↗
          </button>
          <p>INTERVIEWIA · WORKSPACE</p>
        </div>
      </aside>
      <main>
        {view === 'audio' ? (
          <AudioLab />
        ) : view === 'streaming' ? (
          <>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 12 }}>{demoBadge}</div>
            <StreamingStudio />
          </>
        ) : (
          <>
            <header>
              <div>
                <span className="eyebrow">COPILOT MULTILÍNGUE</span>
                <h1>
                  {view === 'live' ? 'Converse sem fronteiras.' : view === 'history' ? 'Histórico de sessões' : 'Contexto profissional'}
                </h1>
                <p>Tradução e assistência contextual em um só lugar.</p>
              </div>
              {demoBadge}
            </header>
            {view === 'profile' ? (
              <>
                <ProfilesView />
                <section className="panel" style={{ marginTop: 20 }}>
                  <h2>Currículo, vaga e fatos verificáveis</h2>
                  <p>
                    Insira apenas dados que você autoriza enviar ao provedor de IA. Este perfil fica salvo localmente
                    neste navegador.
                  </p>
                  <textarea
                    style={{ width: '100%', minHeight: 280 }}
                    value={context}
                    onChange={(e) => {
                      setContext(e.target.value);
                      localStorage.setItem('copilot-context', e.target.value);
                    }}
                    placeholder="Cole aqui seu currículo, portfólio e a descrição da vaga"
                  />
                  <p>Alterações entram em vigor na próxima sessão.</p>
                </section>
              </>
            ) : view === 'history' ? (
              <>
                <HistoryView />
                <section className="panel" style={{ marginTop: 20 }}>
                  <h2>Registros locais</h2>
                  <button onClick={exportHistory}>Exportar JSON</button>{' '}
                  <button
                    className="secondary"
                    onClick={() => {
                      localStorage.removeItem(KEY);
                      setHistory([]);
                    }}
                  >
                    Excluir tudo
                  </button>
                  {history.map((h, i) => (
                    <article key={i} style={{ borderBottom: '1px solid #aaa', padding: '15px 0' }}>
                      <small>{h.at}</small>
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
                  ))}
                </section>
              </>
            ) : (
              <>
                <section className="toolbar">
                  <div>
                    <label>Modo de sessão</label>
                    <select
                      value={mode}
                      onChange={(e) => setMode(e.target.value as 'assist' | 'translate')}
                      disabled={state === 'listening'}
                    >
                      <option value="assist">Tradução + sugestão</option>
                      <option value="translate">Somente tradução</option>
                    </select>
                  </div>
                  <div>
                    <label>Cautela da resposta</label>
                    <select
                      value={caution}
                      disabled={state === 'listening'}
                      onChange={(e) => setCaution(e.target.value as 'strict' | 'balanced' | 'loose')}
                    >
                      <option value="strict">Estrita (padrão seguro)</option>
                      <option value="balanced">Equilibrada</option>
                      <option value="loose">Solta</option>
                    </select>
                  </div>
                  <div>
                    <label>Idioma de destino</label>
                    <select
                      value={target}
                      disabled={state === 'listening'}
                      onChange={(e) => setTarget(e.target.value as any)}
                    >
                      <option value="pt-BR">Português (Brasil)</option>
                      <option value="en">English</option>
                      <option value="es">Español</option>
                    </select>
                  </div>
                  <div className="status">
                    <span className="dot" />
                    {state}
                  </div>
                  {state === 'listening' ? (
                    <button className="secondary" onClick={disconnect}>
                      Encerrar sessão
                    </button>
                  ) : (
                    <button onClick={connect}>Iniciar sessão</button>
                  )}
                </section>
                <div className="panels">
                  <section className="panel">
                    <span className="eyebrow">01 / TRANSCRIÇÃO</span>
                    <h2>O que foi dito</h2>
                    <div className="content">{heard || <span className="muted">O texto recebido aparecerá aqui.</span>}</div>
                  </section>
                  <section className="panel">
                    <span className="eyebrow">02 / TRADUÇÃO</span>
                    <h2>Tradução</h2>
                    <div className="content">{translation || <span className="muted">A tradução aparecerá aqui.</span>}</div>
                  </section>
                  <section className="panel highlight">
                    <span className="eyebrow">03 / ASSISTENTE</span>
                    <h2>Sugestão de resposta</h2>
                    <div className="content">{answer || <span className="muted">Inicie uma sessão e envie uma frase.</span>}</div>
                    {answer && (
                      <p>
                        {answerVerified === false
                          ? 'Não verificado no perfil — nenhuma fonte do contexto cobre esta pergunta.'
                          : answerSources.length > 0
                            ? `Fonte: ${answerSources.map((s) => s.quote || s.label).join(' ')}`
                            : ''}
                      </p>
                    )}
                    <footer>
                      {latency !== null && <span>Processamento: {latency} ms</span>}
                      <button className="secondary" disabled={!answer} onClick={() => navigator.clipboard.writeText(answer)}>
                        Copiar
                      </button>
                    </footer>
                  </section>
                </div>
                <section className="composer">
                  <label>Entrada de fala ou texto</label>
                  <div className="inputrow">
                    <input
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && submit()}
                      placeholder="Ex.: Tell me about your experience with microservices"
                    />
                    <button disabled={state !== 'listening'} onClick={() => submit()}>
                      Processar
                    </button>
                    <button disabled={state !== 'listening'} className="secondary" onClick={toggleMic}>
                      {speech ? 'Parar mic' : 'Microfone'}
                    </button>
                  </div>
                  <div style={{ marginTop: 12 }}>
                    <button
                      className="secondary"
                      disabled={!heard}
                      onClick={() => persist({ at: new Date().toISOString(), heard, translation, answer })}
                    >
                      Salvar turno localmente
                    </button>{' '}
                    <button
                      className="secondary"
                      disabled={!heard}
                      onClick={() => ws.current?.send(JSON.stringify({ type: 'control', action: 'regenerate' }))}
                    >
                      Regenerar
                    </button>
                  </div>
                  <p>
                    O microfone usa reconhecimento de fala do navegador, sujeito à disponibilidade e às políticas do
                    navegador. Não captura áudio de reuniões ou de outras abas. Sem chave Anthropic, a IA é simulada.
                    Solicite consentimento antes de transcrever terceiros.
                  </p>
                </section>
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
