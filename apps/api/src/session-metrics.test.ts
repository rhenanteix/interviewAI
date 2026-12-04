// Etapa 3 do piloto EN→PT-BR — métricas por turno/sessão.
// O relatório nunca contém texto de pergunta, transcrição, tradução,
// resposta ou áudio: só latências, contagens e códigos de erro.
import { describe, it, expect } from 'vitest';
import { SessionMetrics, percentile } from './session-metrics.js';

describe('percentile', () => {
  it('p50/p95 sobre valores ordenados; null sem amostras', () => {
    expect(percentile([], 50)).toBeNull();
    expect(percentile([10], 95)).toBe(10);
    const sorted = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
    expect(percentile(sorted, 50)).toBe(50);
    expect(percentile(sorted, 95)).toBe(100);
  });
});

describe('SessionMetrics', () => {
  it('calcula latência por turno e total, com p50/p95 por sessão', () => {
    const m = new SessionMetrics(true);
    m.recordTurn({ sttLatencyMs: 100, translationLatencyMs: 50, answerLatencyMs: 200, totalLatencyMs: 350, timeToFirstPartialMs: 40 });
    m.recordTurn({ sttLatencyMs: 200, translationLatencyMs: 60, answerLatencyMs: 300, totalLatencyMs: 560, timeToFirstPartialMs: 80 });
    m.recordTurn({ sttLatencyMs: 300, translationLatencyMs: 70, answerLatencyMs: 400, totalLatencyMs: 770 });
    const s = m.summary();
    expect(s.demo).toBe(true);
    expect(s.turns).toBe(3);
    expect(s.turnsCompleted).toBe(3);
    expect(s.turnsWithAnswer).toBe(3);
    expect(s.stt).toMatchObject({ count: 3, min: 100, max: 300, p50: 200, p95: 300 });
    expect(s.translation.p50).toBe(60);
    expect(s.answer.p50).toBe(300);
    // Total por turno = captura → sugestão (não é soma solta: vem do turno).
    expect(s.total).toMatchObject({ count: 3, min: 350, max: 770, p50: 560 });
    expect(s.timeToFirstPartial).toMatchObject({ count: 2, p50: 40 });
  });

  it('conta falhas por código/estágio, reconexões e áudio perdido sem descartar em silêncio', () => {
    const m = new SessionMetrics(false);
    m.recordFailure('STT_PROVIDER_ERROR', 'stt');
    m.recordFailure('STT_PROVIDER_ERROR', 'stt');
    m.recordFailure('ANSWER_FAILED', 'answer');
    m.recordReconnect(1);
    m.recordReconnect(2);
    m.recordFrame(3200);
    m.recordDroppedFrame(64000, 'frame-too-large');
    m.recordAudioLost(256000, 'reconnect-buffer-full');
    const s = m.summary();
    expect(s.failures).toEqual({ STT_PROVIDER_ERROR: 2, ANSWER_FAILED: 1 });
    expect(s.failuresByStage).toEqual({ stt: 2, answer: 1 });
    expect(s.reconnects).toBe(2);
    expect(s.reconnectAttempts).toBe(2);
    expect(s.framesReceived).toBe(1);
    expect(s.framesDropped).toBe(1);
    expect(s.bytesReceived).toBe(3200);
    // Áudio perdido é registrado (bytes + trechos), não some.
    expect(s.audioLostBytes).toBe(320000);
    expect(s.audioLostFrames).toBe(2);
  });

  it('relatório exportável não contém conteúdo sensível (sem transcrição)', () => {
    const m = new SessionMetrics(true);
    m.recordTurn({ sttLatencyMs: 120, translationLatencyMs: 40, answerLatencyMs: 180, totalLatencyMs: 340 });
    m.recordFailure('TRANSLATION_PROVIDER_ERROR', 'translation');
    const report = m.toReport();
    expect(report.format).toBe('interviewia-session-metrics-v1');
    const json = JSON.stringify(report);
    // A pergunta simulada nunca passa por aqui — garante que nenhum
    // texto livre vaze para o relatório.
    expect(json).not.toContain('Tell me about yourself');
    expect(json).not.toContain('Node.js');
    expect(report.metrics.stt.p50).toBe(120);
    const txt = m.toText();
    expect(txt).toContain('modo demo');
    expect(txt).toContain('TRANSLATION_PROVIDER_ERROR=1');
    expect(txt).not.toContain('Tell me about yourself');
  });

  it('sessão sem turnos tem estatísticas vazias, não quebra', () => {
    const s = new SessionMetrics(true).summary();
    expect(s.turns).toBe(0);
    expect(s.stt).toEqual({ count: 0, min: null, max: null, p50: null, p95: null });
    expect(s.failures).toEqual({});
  });
});
