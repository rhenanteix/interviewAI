import React from 'react';
import { Badge, Button, Card, CardDescription, CardHeader, CardTitle } from '@interviewia/ui';
import { Download } from 'lucide-react';

export interface LatencyStats {
  count: number;
  min: number | null;
  max: number | null;
  p50: number | null;
  p95: number | null;
}

/** Relatório `session_metrics` do WebSocket (ver session-metrics.ts). */
export interface SessionMetricsReport {
  demo?: boolean;
  turns?: number;
  turnsCompleted?: number;
  reconnects?: number;
  audioLostBytes?: number;
  failures?: Record<string, number>;
  stt?: LatencyStats;
  translation?: LatencyStats;
  answer?: LatencyStats;
  total?: LatencyStats;
}

function ms(value: number | null | undefined): string {
  return typeof value === 'number' ? `${value} ms` : '—';
}

const ROWS: Array<{ key: keyof Pick<SessionMetricsReport, 'stt' | 'translation' | 'answer' | 'total'>; label: string }> = [
  { key: 'stt', label: 'Transcrição (STT)' },
  { key: 'translation', label: 'Tradução' },
  { key: 'answer', label: 'Sugestão de resposta' },
  { key: 'total', label: 'Total por turno' },
];

export interface SessionMetricsPanelProps {
  /** `metrics.metrics` do evento `session_metrics` (ou o relatório direto). */
  report: SessionMetricsReport | null;
  onExport?: () => void;
}

/**
 * Métricas do piloto por turno/sessão: latências p50/p95, falhas,
 * reconexões e áudio perdido. Só números — nunca texto de transcrição.
 */
export function SessionMetricsPanel({ report, onExport }: SessionMetricsPanelProps) {
  if (!report) return null;
  const failures = Object.entries(report.failures || {});
  return (
    <Card className="metrics-panel">
      <CardHeader>
        <CardTitle>Métricas da sessão</CardTitle>
        <CardDescription>
          Latência por turno (p50/p95) · {report.turns ?? 0} turno(s) · {report.reconnects ?? 0} reconexão(ões) ·{' '}
          {report.audioLostBytes ?? 0} bytes de áudio perdido
        </CardDescription>
      </CardHeader>
      {report.demo && (
        <p className="metrics-panel__demo">
          <Badge tone="warning">Modo demo</Badge> STT, tradução e resposta são simulados — estas latências não valem
          como latência real de provedor.
        </p>
      )}
      <table className="metrics-table">
        <thead>
          <tr>
            <th scope="col">Etapa</th>
            <th scope="col">Turnos</th>
            <th scope="col">p50</th>
            <th scope="col">p95</th>
            <th scope="col">Máx.</th>
          </tr>
        </thead>
        <tbody>
          {ROWS.map(({ key, label }) => {
            const st = report[key];
            return (
              <tr key={key}>
                <th scope="row">{label}</th>
                <td>{st?.count ?? 0}</td>
                <td>{ms(st?.p50)}</td>
                <td>{ms(st?.p95)}</td>
                <td>{ms(st?.max)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="muted metrics-panel__failures">
        Falhas: {failures.length === 0 ? 'nenhuma' : failures.map(([code, n]) => `${code}=${n}`).join(', ')}
      </p>
      {onExport && (
        <div className="card-actions">
          <Button variant="secondary" size="sm" onClick={onExport}>
            <Download size={15} aria-hidden /> Baixar relatório da sessão (JSON)
          </Button>
        </div>
      )}
    </Card>
  );
}
