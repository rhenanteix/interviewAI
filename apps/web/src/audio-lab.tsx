import React, { useEffect, useRef, useState } from 'react';
import { Button, Card, CardDescription, CardHeader, CardTitle, Field, Select } from '@interviewia/ui';

export function AudioLab() {
  const stream = useRef<MediaStream | null>(null);
  const ctx = useRef<AudioContext | null>(null);
  const raf = useRef<number>(0);
  const [active, setActive] = useState(false);
  const [level, setLevel] = useState(0);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [device, setDevice] = useState('');
  const [noise, setNoise] = useState(true);
  const [echo, setEcho] = useState(true);
  const [gain, setGain] = useState(1);
  const [error, setError] = useState('');

  async function stop() {
    cancelAnimationFrame(raf.current);
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    await ctx.current?.close();
    ctx.current = null;
    setActive(false);
    setLevel(0);
  }

  async function start() {
    await stop();
    try {
      const s = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: device ? { ideal: device } : undefined,
          noiseSuppression: noise,
          echoCancellation: echo,
          autoGainControl: true,
        },
        video: false,
      });
      stream.current = s;
      const audio = new AudioContext();
      ctx.current = audio;
      const source = audio.createMediaStreamSource(s);
      const highpass = audio.createBiquadFilter();
      highpass.type = 'highpass';
      highpass.frequency.value = 85;
      const compressor = audio.createDynamicsCompressor();
      compressor.threshold.value = -24;
      compressor.ratio.value = 3;
      const amplifier = audio.createGain();
      amplifier.gain.value = gain;
      const analyser = audio.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(highpass).connect(compressor).connect(amplifier).connect(analyser);
      const buf = new Uint8Array(analyser.fftSize);
      const draw = () => {
        analyser.getByteTimeDomainData(buf);
        let total = 0;
        for (const v of buf) {
          const a = (v - 128) / 128;
          total += a * a;
        }
        setLevel(Math.min(100, Math.round(Math.sqrt(total / buf.length) * 350)));
        raf.current = requestAnimationFrame(draw);
      };
      draw();
      setActive(true);
      setError('');
      const all = await navigator.mediaDevices.enumerateDevices();
      setDevices(all.filter((d) => d.kind === 'audioinput'));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  useEffect(
    () => () => {
      cancelAnimationFrame(raf.current);
      stream.current?.getTracks().forEach((t) => t.stop());
      void ctx.current?.close();
    },
    [],
  );

  return (
    <div className="stack">
      <div className="audio-grid">
        <Card>
          <CardHeader>
            <CardTitle>Entrada de áudio</CardTitle>
          </CardHeader>
          <Field label="Dispositivo">
            <Select value={device} onChange={(e) => setDevice(e.target.value)}>
              <option value="">Microfone padrão</option>
              {devices.map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label || 'Dispositivo de áudio'}
                </option>
              ))}
            </Select>
          </Field>
          <label className="audio-toggle">
            <input type="checkbox" checked={noise} onChange={(e) => setNoise(e.target.checked)} /> Redução de ruído
            do navegador
          </label>
          <label className="audio-toggle">
            <input type="checkbox" checked={echo} onChange={(e) => setEcho(e.target.checked)} /> Cancelamento de eco
          </label>
          <Field label={`Ganho do monitor de processamento: ${gain.toFixed(1)}x`}>
            <input type="range" min="0.5" max="2" step="0.1" value={gain} onChange={(e) => setGain(Number(e.target.value))} aria-label="Ganho do monitor" />
          </Field>
          <p className="muted">
            As configurações de dispositivo e filtros são aplicadas ao iniciar a captura. O controle de ganho é usado
            na análise local e não altera o microfone do sistema.
          </p>
          <div className="card-actions">
            <Button onClick={active ? stop : start}>{active ? 'Encerrar teste' : 'Testar microfone'}</Button>
          </div>
          {error && (
            <p role="alert" className="alert alert--error" style={{ marginTop: 16 }}>
              {error}
            </p>
          )}
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Monitor em tempo real</CardTitle>
            <CardDescription>Filtro passa-altas a 85 Hz, compressão dinâmica e medição RMS local.</CardDescription>
          </CardHeader>
          <div className="meter">
            <div style={{ width: `${level}%` }} />
          </div>
          <strong>{active ? `${level}% de nível relativo` : 'Aguardando captura'}</strong>
          <p className="muted" style={{ marginTop: 12 }}>
            O processamento é apenas diagnóstico: não encaminha áudio para Zoom, Discord ou Teams.
          </p>
          <div className="audio-status">{active ? '● Microfone ativo' : '○ Microfone desligado'}</div>
        </Card>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Como usar com plataformas de reunião</CardTitle>
        </CardHeader>
        <p>
          Para ouvir o interlocutor no console, use a entrada de texto ou o reconhecimento de fala do navegador. Para
          enviar sua voz transformada a outros aplicativos, será necessário um módulo de roteamento de áudio e um
          dispositivo virtual (por exemplo, VB-CABLE no Windows ou BlackHole no macOS). Esta versão não cria um
          dispositivo chamado InterviewIA Virtual Microphone.
        </p>
        <p style={{ marginTop: 12 }}>
          O navegador exige permissão explícita para capturar microfone. Em produção, utilize HTTPS.
        </p>
      </Card>
    </div>
  );
}
