import React, { useEffect, useRef, useState } from 'react';
import { Badge, Button, Card, CardDescription, CardHeader, CardTitle, Eyebrow, Field, Input, Select } from '@interviewia/ui';
import { Mic, MonitorUp, Square } from 'lucide-react';
import { ensureAudioConsent, hasValidAudioConsent, grantAudioConsent, CURRENT_POLICY_VERSION } from './api';
import { SessionMetricsPanel, type SessionMetricsReport } from './components/metrics';

const API = import.meta.env.VITE_API_URL || 'http://localhost:3001';

function pcm16(input: Float32Array, rate: number) {
  const ratio = rate / 16000;
  const n = Math.floor(input.length / ratio);
  const out = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    const x = Math.max(-1, Math.min(1, input[Math.floor(i * ratio)] || 0));
    out[i] = x < 0 ? x * 32768 : x * 32767;
  }
  return out.buffer;
}

export function StreamingStudio() {
  const ws = useRef<WebSocket | null>(null);
  const ctx = useRef<AudioContext | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const processor = useRef<AudioWorkletNode | null>(null);
  const [token, setToken] = useState(localStorage.getItem('interviewia-token') || '');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [registering, setRegistering] = useState(false);
  const [state, setState] = useState('Parado');
  const [transcript, setTranscript] = useState('');
  const [speaker, setSpeaker] = useState('');
  const [error, setError] = useState('');
  const [source, setSource] = useState<'mic' | 'tab'>('tab');
  const [target, setTarget] = useState('pt-BR');
  const [translation, setTranslation] = useState('');
  const [answer, setAnswer] = useState('');
  const [speak, setSpeak] = useState(false);
  const [mode, setMode] = useState<'assist' | 'translate'>('assist');
  // Etapa 3 — relatório de métricas da sessão (latências p50/p95,
  // falhas, reconexões, áudio perdido). Sem texto de transcrição.
  const [metrics, setMetrics] = useState<{ metrics?: SessionMetricsReport } | null>(null);
  // Etapa 4 — nível de cautela da sugestão (padrão strict, o seguro) e
  // fontes da última resposta (trechos do perfil que a fundamentam).
  const [caution, setCaution] = useState<'strict' | 'balanced' | 'loose'>('strict');
  const [answerSources, setAnswerSources] = useState<any[]>([]);
  const [answerVerified, setAnswerVerified] = useState<boolean | null>(null);

  function exportMetrics() {
    if (!metrics) return;
    const blob = new Blob([JSON.stringify(metrics, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'interviewia-session-metrics.json';
    a.click();
    URL.revokeObjectURL(a.href);
  }

  // Gate de consentimento (Etapa 2 do piloto): null = ainda não verificado.
  const [consent, setConsent] = useState<boolean | null>(null);
  useEffect(() => {
    if (!token) {
      setConsent(null);
      return;
    }
    let cancelled = false;
    void hasValidAudioConsent()
      .then((ok) => {
        if (!cancelled) setConsent(ok);
      })
      .catch(() => {
        if (!cancelled) setConsent(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  async function acceptConsent() {
    setError('');
    const ok = await grantAudioConsent();
    if (ok) setConsent(true);
    else setError('Não foi possível registrar o consentimento. Verifique se a API está rodando e tente novamente.');
  }

  async function login() {
    const response = await fetch(`${API}/api/v1/auth/${registering ? 'register' : 'login'}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const data = await response.json();
    if (!response.ok) {
      setError(data.error || 'Login failed');
      return;
    }
    localStorage.setItem('interviewia-token', data.accessToken);
    setToken(data.accessToken);
    setError('');
  }

  async function stop() {
    processor.current?.disconnect();
    processor.current = null;
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    await ctx.current?.close();
    ctx.current = null;
    if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(JSON.stringify({ type: 'stop' }));
    ws.current?.close();
    ws.current = null;
    setState('Parado');
  }

  async function start() {
    try {
      setError('');
      setTranscript('');
      setTranslation('');
      setAnswer('');
      setState('Solicitando permissão');
      // Gate de consentimento (Etapa 2 do piloto): verifica na API antes de
      // pedir o microfone ou a tela — sem aceite válido, nada é capturado.
      await ensureAudioConsent();
      const media =
        source === 'mic'
          ? await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
          : await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true });
      stream.current = media;
      const audioTrack = media.getAudioTracks()[0];
      if (!audioTrack) throw Error('A fonte selecionada não compartilhou áudio. Ative Compartilhar áudio da aba.');
      const response = await fetch(`${API}/v1/audio-ticket`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await response.json();
      if (!response.ok) throw Error(data.error || 'Falha ao obter ticket');
      const socket = new WebSocket(`${API.replace(/^http/, 'ws')}/v1/audio-stream?ticket=${encodeURIComponent(data.ticket)}`);
      ws.current = socket;
      socket.onopen = () =>
        socket.send(JSON.stringify({ type: 'configure', target_lang: target, mode, caution, context: localStorage.getItem('copilot-context') || '' }));
      socket.onmessage = (e) => {
        const d = JSON.parse(e.data);
        if (d.type === 'audio_ready') setState('Transcrevendo ao vivo');
        if (d.type === 'processing') setState('Gerando tradução e resposta...');
        if (d.type === 'transcript') {
          setTranscript(d.text);
          setSpeaker((d.speakers || []).map((x: number) => `Pessoa ${x + 1}`).join(', ') || 'Não identificado');
        }
        if (d.type === 'translation') {
          setTranslation(d.text);
          setState('Transcrevendo ao vivo');
        }
        if (d.type === 'answer') {
          setAnswer(d.text);
          setAnswerSources(Array.isArray(d.sources) ? d.sources : []);
          setAnswerVerified(typeof d.verified === 'boolean' ? d.verified : null);
          if (speak && 'speechSynthesis' in window) {
            speechSynthesis.cancel();
            const u = new SpeechSynthesisUtterance(d.text);
            u.lang = 'en-US';
            speechSynthesis.speak(u);
          }
        }
        if (d.type === 'session_metrics') setMetrics(d.metrics);
        if (d.type === 'error') setError(d.code);
      };
      socket.onerror = () => setError('Conexão de áudio interrompida');
      socket.onclose = () => setState('Desconectado — reinicie a captura');
      audioTrack.onended = () => void stop();
      const audioContext = new AudioContext();
      ctx.current = audioContext;
      const src = audioContext.createMediaStreamSource(new MediaStream([audioTrack]));
      await audioContext.audioWorklet.addModule(new URL('./pcm-worklet.js', import.meta.url).href);
      const node = new AudioWorkletNode(audioContext, 'pcm16-capture');
      processor.current = node;
      node.port.onmessage = (e) => {
        if (socket.readyState === WebSocket.OPEN && socket.bufferedAmount < 256000) socket.send(e.data);
      };
      src.connect(node);
      const silence = audioContext.createGain();
      silence.gain.value = 0;
      node.connect(silence);
      silence.connect(audioContext.destination);
      await audioContext.resume();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(
        msg === 'CONSENT_REQUIRED'
          ? 'Você ainda não aceitou a política atual de captura de áudio. Aceite-a acima antes de iniciar a captura.'
          : msg,
      );
      await stop();
    }
  }

  const capturing = Boolean(stream.current);
  return (
    <div className="stack">
      <Card>
        <CardHeader>
          <Eyebrow>Streaming PCM16 · Deepgram Nova-3</Eyebrow>
          <CardTitle>Transcrição de áudio em tempo real</CardTitle>
          <CardDescription>
            Capture seu microfone ou o áudio compartilhado de uma aba. Requer HTTPS ou localhost, permissão explícita
            e DEEPGRAM_API_KEY na API.
          </CardDescription>
        </CardHeader>

        {!token && (
          <Card flat style={{ marginBottom: 16 }}>
            <CardHeader>
              <CardTitle>Autenticação necessária para áudio</CardTitle>
            </CardHeader>
            <div className="stack">
              <Field label="E-mail">
                <Input aria-label="Email" type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} />
              </Field>
              <Field label="Senha">
                <Input aria-label="Senha" type="password" placeholder="Senha" value={password} onChange={(e) => setPassword(e.target.value)} />
              </Field>
              <div className="card-actions">
                <Button onClick={() => void login()}>{registering ? 'Criar conta' : 'Entrar'}</Button>
                <Button variant="secondary" onClick={() => setRegistering(!registering)}>
                  {registering ? 'Já tenho conta' : 'Criar conta'}
                </Button>
              </div>
            </div>
          </Card>
        )}

        {token && consent === false && (
          <div className="consent-banner" role="alert">
            <p>
              Para transcrever, a InterviewIA captura o áudio do microfone ou da aba. O áudio é processado em tempo
              real e não é armazenado por padrão. Ao aceitar, você permite a captura para este propósito, conforme a
              política versão {CURRENT_POLICY_VERSION}.
            </p>
            <Button onClick={() => void acceptConsent()}>Aceitar captura de áudio</Button>
          </div>
        )}
        {token && consent === true && (
          <p>
            <Badge tone="success">Consentimento aceito · política v{CURRENT_POLICY_VERSION}</Badge>
          </p>
        )}

        <div className="form-grid" style={{ marginTop: 16 }}>
          <Field label="Idioma da tradução">
            <Select value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="pt-BR">Português</option>
              <option value="en">English</option>
              <option value="es">Español</option>
              <option value="zh-CN">中文</option>
            </Select>
          </Field>
          <Field label="Modo">
            <Select value={mode} onChange={(e) => setMode(e.target.value as 'assist' | 'translate')}>
              <option value="assist">Tradução + resposta</option>
              <option value="translate">Somente tradução</option>
            </Select>
          </Field>
          <Field label="Cautela da resposta">
            <Select value={caution} onChange={(e) => setCaution(e.target.value as 'strict' | 'balanced' | 'loose')}>
              <option value="strict">Estrita — sem cobertura, diz que não tem a informação no perfil</option>
              <option value="balanced">Equilibrada — sem cobertura, resposta genérica marcada como não verificada</option>
              <option value="loose">Solta — sem cobertura, resposta genérica (nunca inventa fatos)</option>
            </Select>
          </Field>
          <Field label="Fonte de áudio">
            <Select value={source} onChange={(e) => setSource(e.target.value as 'mic' | 'tab')}>
              <option value="mic">Microfone</option>
              <option value="tab">Aba ou tela (com áudio)</option>
            </Select>
          </Field>
        </div>

        <label className="audio-toggle">
          <input type="checkbox" checked={speak} onChange={(e) => setSpeak(e.target.checked)} /> Ler sugestão em voz
          alta (TTS do navegador)
        </label>

        <div className="card-actions">
          <Button onClick={() => void start()} disabled={capturing || !token || consent === false}>
            <Mic size={15} aria-hidden /> Iniciar captura real
          </Button>
          <Button variant="secondary" onClick={() => void stop()}>
            <Square size={15} aria-hidden /> Encerrar
          </Button>
          <span className="live-status">
            <span className={`dot${capturing ? '' : ' dot--idle'}`} />
            Estado: {state}
          </span>
        </div>
        {error && (
          <p role="alert" className="alert alert--error" style={{ marginTop: 16 }}>
            Erro: {error}
          </p>
        )}
      </Card>

      <div className="live-panels">
        <Card className="live-panel">
          <CardHeader>
            <Eyebrow>Transcrição{speaker ? ` · ${speaker}` : ''}</Eyebrow>
            <CardTitle>O que foi dito</CardTitle>
          </CardHeader>
          <div className="live-panel__content">{transcript || <span className="muted">Aguardando áudio…</span>}</div>
        </Card>
        <Card className="live-panel">
          <CardHeader>
            <Eyebrow>Tradução</Eyebrow>
            <CardTitle>Tradução</CardTitle>
          </CardHeader>
          <div className="live-panel__content">{translation || <span className="muted">Aguardando…</span>}</div>
        </Card>
        <Card className="live-panel live-panel--answer">
          <CardHeader>
            <Eyebrow>Assistente</Eyebrow>
            <CardTitle>Resposta sugerida</CardTitle>
          </CardHeader>
          <div className="live-panel__content">{answer || <span className="muted">Aguardando…</span>}</div>
          {answer && answerVerified === false && (
            <ul className="sources sources--unverified">
              <li>Não verificado no perfil — nenhuma fonte do contexto cobre esta pergunta.</li>
            </ul>
          )}
          {answer && answerVerified !== false && answerSources.length > 0 && (
            <ul className="sources sources--verified">
              {answerSources.map((s: any, i: number) => (
                <li key={i}>
                  <strong>Fonte:</strong> {s.quote || s.label}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {metrics?.metrics && <SessionMetricsPanel report={metrics.metrics} onExport={exportMetrics} />}

      <p className="muted">
        O modo demonstrativo exige ANTHROPIC_API_KEY para respostas reais. TTS usa vozes locais do navegador e não
        cria microfone virtual.
      </p>
    </div>
  );
}
