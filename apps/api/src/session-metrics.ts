// Etapa 3 do piloto EN→PT-BR — métricas de qualidade e latência por sessão.
//
// O que é registrado, por turno e por sessão (só números e códigos —
// NUNCA texto de pergunta, transcrição, tradução, resposta ou áudio
// bruto; ver `toReport()`/`summary()` — não há campo de texto livre):
//  - latência de STT (primeiro frame de áudio → evento final),
//    de tradução (final → tradução), de sugestão (tradução → resposta),
//    tempo até o primeiro parcial, e latência total por turno
//    (primeiro frame → sugestão);
//  - contadores de falha por código e estágio (stt/translation/answer),
//    reconexões, áudio perdido (bytes/frames descartados — registrados,
//    nunca descartados em silêncio, cf. auditoria §6.7) e frames recebidos.
// O relatório exportável (`session_metrics` via WS, ou `toReport()` /
// `toText()`) traz p50/p95 por sessão. `demo` indica modo demo: sem
// chave, STT/tradução/resposta são simulados — as latências medidas
// nesse modo NÃO valem como latência real de provedor.

export interface TurnLatencies {
  /** ms do primeiro frame de áudio do turno até o evento final (STT). */
  sttLatencyMs?: number;
  /** ms do final até a tradução. */
  translationLatencyMs?: number;
  /** ms da tradução até a sugestão de resposta. */
  answerLatencyMs?: number;
  /** ms do primeiro frame de áudio até a sugestão (fim do turno). */
  totalLatencyMs?: number;
  /** ms do primeiro frame de áudio até o primeiro parcial. */
  timeToFirstPartialMs?: number;
}

export interface LatencyStats {
  count: number;
  min: number | null;
  max: number | null;
  p50: number | null;
  p95: number | null;
}

export interface SessionMetricsSummary {
  demo: boolean;
  startedAt: string;
  durationMs: number;
  turns: number;
  turnsCompleted: number;
  turnsWithAnswer: number;
  framesReceived: number;
  framesDropped: number;
  bytesReceived: number;
  audioLostBytes: number;
  audioLostFrames: number;
  reconnects: number;
  reconnectAttempts: number;
  failures: Record<string, number>;
  failuresByStage: Record<string, number>;
  stt: LatencyStats;
  translation: LatencyStats;
  answer: LatencyStats;
  total: LatencyStats;
  timeToFirstPartial: LatencyStats;
}

/** Percentil sobre valores já ordenados; null sem amostras. */
export function percentile(sorted: number[], p: number): number | null {
  if (!sorted.length) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function stats(values: number[]): LatencyStats {
  if (!values.length) return { count: 0, min: null, max: null, p50: null, p95: null };
  const sorted = [...values].sort((a, b) => a - b);
  return {
    count: values.length,
    min: sorted[0],
    max: sorted[sorted.length - 1],
    p50: percentile(sorted, 50),
    p95: percentile(sorted, 95),
  };
}

export class SessionMetrics {
  private readonly startedAtMs = Date.now();
  private readonly demo: boolean;
  private turns: TurnLatencies[] = [];
  private failures: Record<string, number> = {};
  private failuresByStage: Record<string, number> = {};
  private framesReceived = 0;
  private framesDropped = 0;
  private bytesReceived = 0;
  private audioLostBytes = 0;
  private audioLostFrames = 0;
  private reconnects = 0;
  private reconnectAttempts = 0;

  constructor(demo: boolean) {
    this.demo = demo;
  }

  recordFrame(bytes: number): void {
    this.framesReceived++;
    this.bytesReceived += bytes;
  }

  /** Frame descartado (inválido/grande demais): conta como áudio perdido. */
  recordDroppedFrame(bytes: number, _reason: string): void {
    this.framesDropped++;
    this.audioLostBytes += bytes;
    this.audioLostFrames++;
  }

  /** Áudio perdido por outro motivo (ex.: buffer de reconexão cheio). */
  recordAudioLost(bytes: number, _reason: string): void {
    this.audioLostBytes += bytes;
    this.audioLostFrames++;
  }

  recordFailure(code: string, stage: string): void {
    this.failures[code] = (this.failures[code] ?? 0) + 1;
    this.failuresByStage[stage] = (this.failuresByStage[stage] ?? 0) + 1;
  }

  recordReconnect(attempt: number): void {
    this.reconnects++;
    this.reconnectAttempts = Math.max(this.reconnectAttempts, attempt);
  }

  /** Um turno encerrado (com ao menos a latência de STT). */
  recordTurn(lat: TurnLatencies): void {
    this.turns.push({ ...lat });
  }

  get turnCount(): number {
    return this.turns.length;
  }

  summary(): SessionMetricsSummary {
    const pick = (key: keyof TurnLatencies): number[] =>
      this.turns.map((t) => t[key]).filter((v): v is number => typeof v === 'number');
    return {
      demo: this.demo,
      startedAt: new Date(this.startedAtMs).toISOString(),
      durationMs: Date.now() - this.startedAtMs,
      turns: this.turns.length,
      turnsCompleted: pick('sttLatencyMs').length,
      turnsWithAnswer: pick('answerLatencyMs').length,
      framesReceived: this.framesReceived,
      framesDropped: this.framesDropped,
      bytesReceived: this.bytesReceived,
      audioLostBytes: this.audioLostBytes,
      audioLostFrames: this.audioLostFrames,
      reconnects: this.reconnects,
      reconnectAttempts: this.reconnectAttempts,
      failures: { ...this.failures },
      failuresByStage: { ...this.failuresByStage },
      stt: stats(pick('sttLatencyMs')),
      translation: stats(pick('translationLatencyMs')),
      answer: stats(pick('answerLatencyMs')),
      total: stats(pick('totalLatencyMs')),
      timeToFirstPartial: stats(pick('timeToFirstPartialMs')),
    };
  }

  /** Relatório exportável (JSON): só números/códigos — sem conteúdo sensível. */
  toReport(): { format: string; generatedAt: string; metrics: SessionMetricsSummary } {
    return { format: 'interviewia-session-metrics-v1', generatedAt: new Date().toISOString(), metrics: this.summary() };
  }

  /** Mesmo relatório em texto simples (TXT), para colar no checklist. */
  toText(): string {
    const s = this.summary();
    const line = (label: string, st: LatencyStats): string =>
      `${label}: n=${st.count} min=${st.min ?? '-'} p50=${st.p50 ?? '-'} p95=${st.p95 ?? '-'} max=${st.max ?? '-'} ms`;
    const failures = Object.entries(s.failures).map(([c, n]) => `${c}=${n}`).join(', ') || 'nenhuma';
    return [
      `InterviewIA — métricas da sessão (modo ${s.demo ? 'demo — STT/tradução/resposta simulados' : 'real'})`,
      `Início: ${s.startedAt} · duração: ${s.durationMs} ms · turnos: ${s.turns} (com resposta: ${s.turnsWithAnswer})`,
      line('STT', s.stt),
      line('Tradução', s.translation),
      line('Resposta', s.answer),
      line('Total por turno', s.total),
      line('Até 1º parcial', s.timeToFirstPartial),
      `Frames: recebidos=${s.framesReceived} descartados=${s.framesDropped} · bytes recebidos=${s.bytesReceived} · áudio perdido: ${s.audioLostBytes} bytes em ${s.audioLostFrames} trechos`,
      `Reconexões: ${s.reconnects} (tentativas: ${s.reconnectAttempts}) · falhas: ${failures}`,
    ].join('\n');
  }
}
