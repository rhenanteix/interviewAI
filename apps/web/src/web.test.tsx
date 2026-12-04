import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { Dashboard } from './components/dashboard';
import { SessionMetricsPanel } from './components/metrics';
import { ApiError, isPlanLimitError, planName } from './platform';
import type { PlanInfo, SessionItem, UsageSummary } from './platform';

const noop = () => {};

/** renderToString insere `<!-- -->` entre expressões JSX; remove para asserções de texto. */
function text(html: string): string {
  return html.replace(/<!-- -->/g, '');
}

const usage: UsageSummary = {
  period: '2026-12',
  plan: 'free',
  limits: { sessionsPerMonth: 5, audioMinutesPerMonth: 30, documents: 3, agents: 1 },
  used: { sessions: 2, audioMinutes: 10, documents: 1, agents: 1 },
  remaining: { sessions: 3, audioMinutes: 20, documents: 2, agents: 0 },
};

const plans: PlanInfo[] = [
  { id: 'free', name: 'Free', priceMonthly: 0, currency: 'BRL', limits: usage.limits },
  { id: 'pro', name: 'Pro', priceMonthly: 49, currency: 'BRL', limits: { sessionsPerMonth: 100, audioMinutesPerMonth: 600, documents: 50, agents: 5 } },
];

const sessions: SessionItem[] = [
  { id: 's1', startedAt: '2026-12-04T10:00:00.000Z', mode: 'assist', turns: [{ original: 'Hello' }], endedAt: '2026-12-04T10:05:00.000Z' },
  { id: 's2', startedAt: '2026-12-03T09:00:00.000Z', mode: 'translate', turnCount: 4 },
];

describe('dashboard', () => {
  const html = text(renderToString(
    <Dashboard usage={usage} plans={plans} recentSessions={sessions} loading={false} error="" onStartSession={noop} onNavigate={noop} />,
  ));

  it('mostra o plano atual e o uso do mês com limites', () => {
    expect(html).toContain('Free');
    expect(html).toContain('Sessões');
    expect(html).toContain('2 / 5');
    expect(html).toContain('Minutos de áudio');
    expect(html).toContain('10 / 30');
    expect(html).toContain('Documentos');
    expect(html).toContain('1 / 3');
  });

  it('tem o atalho de 1 clique para iniciar a sessão', () => {
    expect(html).toContain('Iniciar sessão ao vivo');
  });

  it('lista as últimas sessões', () => {
    expect(html).toContain('Últimas sessões');
    expect(html).toContain('1 turno(s)');
    expect(html).toContain('4 turno(s)');
  });

  it('explica o consentimento antes da captura', () => {
    expect(html).toContain('Aceite a captura de áudio');
    expect(html).toContain('Sem aceite, nada é capturado');
  });

  it('sem sessões, mostra o estado vazio com o próximo passo', () => {
    const empty = text(renderToString(
      <Dashboard usage={usage} plans={plans} recentSessions={[]} loading={false} error="" onStartSession={noop} onNavigate={noop} />,
    ));
    expect(empty).toContain('Nenhuma sessão registrada ainda');
  });
});

describe('métricas da sessão', () => {
  const html = text(renderToString(
    <SessionMetricsPanel
      report={{
        demo: true,
        turns: 3,
        reconnects: 1,
        audioLostBytes: 0,
        failures: { STT_TIMEOUT: 1 },
        stt: { count: 3, min: 100, max: 400, p50: 180, p95: 390 },
        translation: { count: 3, min: 200, max: 600, p50: 320, p95: 580 },
        answer: { count: 2, min: 300, max: 900, p50: 500, p95: 880 },
        total: { count: 3, min: 700, max: 1800, p50: 1000, p95: 1750 },
      }}
    />,
  ));

  it('mostra p50/p95 por etapa (STT, tradução, resposta, total)', () => {
    expect(html).toContain('Transcrição (STT)');
    expect(html).toContain('180 ms');
    expect(html).toContain('390 ms');
    expect(html).toContain('Tradução');
    expect(html).toContain('320 ms');
    expect(html).toContain('Sugestão de resposta');
    expect(html).toContain('500 ms');
    expect(html).toContain('Total por turno');
    expect(html).toContain('1000 ms');
  });

  it('avisa que as latências do modo demo não são reais', () => {
    expect(html).toContain('Modo demo');
    expect(html).toContain('não valem como latência real');
  });

  it('mostra falhas, reconexões e turnos', () => {
    expect(html).toContain('STT_TIMEOUT=1');
    expect(html).toContain('1 reconexão');
    expect(html).toContain('3 turno(s)');
  });
});

describe('limite de plano (402)', () => {
  it('identifica o erro PLAN_LIMIT_EXCEEDED e outros erros não', () => {
    expect(isPlanLimitError(new ApiError('Limite do plano free excedido para documents (3/3).', 402, 'PLAN_LIMIT_EXCEEDED'))).toBe(true);
    expect(isPlanLimitError(new ApiError('Não foi possível enviar o documento (HTTP 500)', 500))).toBe(false);
    expect(isPlanLimitError(new Error('outro erro'))).toBe(false);
  });

  it('nomeia os planos sem inventar preço', () => {
    expect(planName('free')).toBe('Free');
    expect(planName('pro')).toBe('Pro');
    expect(planName('teams')).toBe('Teams');
  });
});
