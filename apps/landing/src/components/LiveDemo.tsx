import { useEffect, useState } from 'react';
import { Badge, Button } from '@interviewia/ui';
import { DEMO_SCRIPT, type Messages } from '../i18n';

const STEP_MS = 2600;

const WAVE_BARS = Array.from({ length: 34 }, (_, i) => 12 + Math.abs(Math.sin(i * 1.71)) * 55);

interface DemoStep {
  label: string;
  text: string;
  lang: string;
  source?: string;
}

/**
 * Demonstração simulada do fluxo ao vivo EN → PT-BR.
 *
 * Não há áudio real aqui: os 4 passos avançam sozinhos (ou pelo
 * controle de reproduzir/pausar) para mostrar o que o console faz —
 * pergunta → transcrição → tradução → sugestão com fonte do CV.
 * O selo "Demonstração simulada" deixa isso explícito.
 */
export function LiveDemo({ t }: { t: Messages }) {
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(true);

  useEffect(() => {
    if (!playing) return undefined;
    const id = window.setInterval(() => setStep((s) => (s + 1) % 4), STEP_MS);
    return () => window.clearInterval(id);
  }, [playing]);

  const steps: DemoStep[] = [
    { label: t.demo.stepQuestion, text: DEMO_SCRIPT.question, lang: 'en' },
    { label: t.demo.stepTranscript, text: DEMO_SCRIPT.question, lang: 'en' },
    { label: t.demo.stepTranslation, text: DEMO_SCRIPT.translation, lang: 'pt-BR' },
    {
      label: t.demo.stepSuggestion,
      text: DEMO_SCRIPT.suggestion,
      lang: 'en',
      source: t.demo.source,
    },
  ];

  return (
    <div className="demo" data-theme="dark" aria-label={`${t.demo.live} · ${t.demo.direction}`}>
      <div className="demo-head">
        <span className="demo-live">
          <span className="demo-live-dot" aria-hidden="true" />
          {t.demo.live}
        </span>
        <span className="demo-direction">{t.demo.direction}</span>
        <Badge tone="warning">{t.demo.badge}</Badge>
      </div>

      <div className="demo-wave" aria-hidden="true">
        {WAVE_BARS.map((h, i) => (
          <i key={i} style={{ height: `${h}%` }} />
        ))}
      </div>

      <ol className="demo-steps">
        {steps.map((s, i) => {
          const state = i < step ? 'done' : i === step ? 'active' : 'pending';
          return (
            <li key={s.label} className={`demo-step demo-step--${state}`}>
              <button
                type="button"
                className="demo-step-button"
                onClick={() => {
                  setStep(i);
                  setPlaying(false);
                }}
                aria-current={state === 'active' ? 'step' : undefined}
              >
                <small>{s.label}</small>
                <p lang={s.lang}>{s.text}</p>
                {s.source ? <span className="demo-source">{s.source}</span> : null}
              </button>
            </li>
          );
        })}
      </ol>

      <div className="demo-controls">
        <Button
          variant="secondary"
          size="sm"
          onClick={() => setPlaying((p) => !p)}
          aria-pressed={playing}
        >
          {playing ? `❚❚ ${t.demo.pause}` : `▶ ${t.demo.play}`}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setStep(0);
            setPlaying(true);
          }}
        >
          ↺ {t.demo.replay}
        </Button>
        <span className="demo-dots" aria-hidden="true">
          {steps.map((_, i) => (
            <i key={i} className={i <= step ? 'on' : ''} />
          ))}
        </span>
      </div>

      <p className="demo-note">{t.demo.note}</p>
    </div>
  );
}
