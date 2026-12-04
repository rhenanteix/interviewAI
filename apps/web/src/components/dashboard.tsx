import React from 'react';
import { Badge, Button, Card, CardDescription, CardHeader, CardTitle, Eyebrow } from '@interviewia/ui';
import { ArrowRight, CalendarClock, FileText, Mic, Play, Users } from 'lucide-react';
import {
  USAGE_LABELS,
  formatDate,
  planName,
  turnCountOf,
  type PlanInfo,
  type SessionItem,
  type UsageKind,
  type UsageSummary,
} from '../platform';

export type DashboardView = 'live' | 'streaming' | 'history' | 'profile' | 'settings';

const USAGE_ICONS: Record<UsageKind, React.ReactNode> = {
  sessions: <CalendarClock size={16} aria-hidden />,
  audioMinutes: <Mic size={16} aria-hidden />,
  documents: <FileText size={16} aria-hidden />,
  agents: <Users size={16} aria-hidden />,
};

const USAGE_ORDER: UsageKind[] = ['sessions', 'audioMinutes', 'documents', 'agents'];

function UsageBar({ kind, used, limit }: { kind: UsageKind; used: number; limit: number }) {
  const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  const nearLimit = pct >= 80;
  return (
    <div className="usage-row">
      <div className="usage-row__head">
        <span className="usage-row__label">
          {USAGE_ICONS[kind]} {USAGE_LABELS[kind]}
        </span>
        <span className="usage-row__value">
          {used} / {limit}
        </span>
      </div>
      <div className="usage-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`${USAGE_LABELS[kind]}: ${used} de ${limit} usados`}>
        <div className={`usage-bar__fill${nearLimit ? ' usage-bar__fill--warn' : ''}`} style={{ width: `${pct}%` }} />
      </div>
      {nearLimit && <p className="usage-row__hint">Perto do limite do plano — considere fazer upgrade.</p>}
    </div>
  );
}

export interface DashboardProps {
  usage: UsageSummary | null;
  plans: PlanInfo[];
  recentSessions: SessionItem[];
  loading: boolean;
  error: string;
  onStartSession: () => void;
  onNavigate: (view: DashboardView) => void;
}

/**
 * Dashboard do console: plano atual e uso do mês, atalho de 1 clique para
 * iniciar uma sessão ao vivo e as últimas sessões registradas.
 * Componente puro — os dados chegam por props (ver `main.tsx`).
 */
export function Dashboard({ usage, plans, recentSessions, loading, error, onStartSession, onNavigate }: DashboardProps) {
  const currentPlan = plans.find((p) => usage && p.id === usage.plan);
  return (
    <div className="dashboard">
      <header className="page-header">
        <div>
          <Eyebrow>InterviewIA · Console</Eyebrow>
          <h1>Seu copiloto está pronto.</h1>
          <p>Comece uma sessão, revise o histórico ou ajuste seu contexto — tudo em poucos cliques.</p>
        </div>
        <Button size="lg" onClick={onStartSession}>
          <Play size={18} aria-hidden /> Iniciar sessão ao vivo
        </Button>
      </header>

      {error && (
        <p role="alert" className="alert alert--error">
          {error}
        </p>
      )}

      <div className="dashboard__grid">
        <Card className="dashboard__plan">
          <CardHeader>
            <CardTitle>Plano atual</CardTitle>
            <CardDescription>Uso do mês {usage ? `(${usage.period})` : ''} — os limites são do plano vigente.</CardDescription>
          </CardHeader>
          {loading ? (
            <p className="muted">Carregando uso do plano…</p>
          ) : usage ? (
            <>
              <div className="plan-head">
                <span className="plan-head__name">{planName(usage.plan)}</span>
                <Badge tone="brand">{planName(usage.plan)}</Badge>
                {currentPlan && (
                  <span className="muted">
                    {currentPlan.priceMonthly === 0
                      ? 'R$ 0/mês'
                      : `R$ ${currentPlan.priceMonthly}/mês`}
                  </span>
                )}
              </div>
              {USAGE_ORDER.map((kind) => (
                <UsageBar key={kind} kind={kind} used={usage.used[kind]} limit={usage.limits[kind === 'sessions' ? 'sessionsPerMonth' : kind === 'audioMinutes' ? 'audioMinutesPerMonth' : kind]} />
              ))}
              <div className="card-actions">
                <Button variant="secondary" size="sm" onClick={() => onNavigate('settings')}>
                  Ver plano e privacidade <ArrowRight size={15} aria-hidden />
                </Button>
              </div>
            </>
          ) : (
            <p className="muted">Não foi possível carregar o uso do plano. A API pode estar fora do ar.</p>
          )}
        </Card>

        <Card className="dashboard__sessions">
          <CardHeader>
            <CardTitle>Últimas sessões</CardTitle>
            <CardDescription>Sessões registradas no servidor, com turnos e latências.</CardDescription>
          </CardHeader>
          {loading ? (
            <p className="muted">Carregando sessões…</p>
          ) : recentSessions.length === 0 ? (
            <p className="muted">
              Nenhuma sessão registrada ainda. Inicie uma sessão ao vivo ou no streaming para ver o histórico aqui.
            </p>
          ) : (
            <ul className="session-list">
              {recentSessions.slice(0, 5).map((s) => (
                <li key={s.id} className="session-list__item">
                  <div>
                    <strong>{formatDate(s.startedAt || s.createdAt)}</strong>
                    <div className="muted">
                      {turnCountOf(s)} turno(s)
                      {s.mode ? ` · modo ${s.mode}` : ''}
                      {s.endedAt ? ' · encerrada' : ' · aberta'}
                    </div>
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => onNavigate('history')}>
                    Abrir <ArrowRight size={14} aria-hidden />
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <div className="card-actions">
            <Button variant="secondary" size="sm" onClick={() => onNavigate('history')}>
              Ver todo o histórico
            </Button>
            <Button variant="ghost" size="sm" onClick={() => onNavigate('profile')}>
              Preparar perfil e CV
            </Button>
          </div>
        </Card>
      </div>

      <Card className="dashboard__how">
        <CardHeader>
          <CardTitle>Como funciona</CardTitle>
          <CardDescription>Três passos — sem instalar nada além do navegador.</CardDescription>
        </CardHeader>
        <ol className="steps">
          <li>
            <strong>1 · Aceite a captura de áudio</strong>
            <span>Consentimento explícito (LGPD), revogável a qualquer momento. Sem aceite, nada é capturado.</span>
          </li>
          <li>
            <strong>2 · Fale ou digite</strong>
            <span>Microfone do navegador, áudio de uma aba ou entrada de texto — transcrição, tradução e sugestão na mesma tela.</span>
          </li>
          <li>
            <strong>3 · Responda com contexto</strong>
            <span>A sugestão usa seu perfil e documentos como fonte — e avisa quando não há cobertura no contexto.</span>
          </li>
        </ol>
      </Card>
    </div>
  );
}
