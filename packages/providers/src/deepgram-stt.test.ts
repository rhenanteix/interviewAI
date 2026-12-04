import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import { DeepgramSttProvider } from './deepgram-stt.js';

class MockWebSocket {
  static OPEN = 1;
  static CONNECTING = 0;
  static CLOSING = 2;
  static CLOSED = 3;
  static instances: MockWebSocket[] = [];

  url: string;
  protocols: unknown;
  binaryType = 'arraybuffer';
  readyState = 0;
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  sent: unknown[] = [];
  closed = false;

  constructor(url: string, protocols?: unknown) {
    this.url = url;
    this.protocols = protocols;
    MockWebSocket.instances.push(this);
  }

  send(data: unknown): void {
    this.sent.push(data);
  }

  close(): void {
    this.closed = true;
    this.readyState = MockWebSocket.CLOSED;
  }

  simulateOpen(): void {
    this.readyState = MockWebSocket.OPEN;
    this.onopen?.(new Event('open'));
  }

  simulateMessage(data: unknown): void {
    this.onmessage?.({ data: JSON.stringify(data) } as MessageEvent);
  }

  simulateClose(code: number, reason = ''): void {
    this.readyState = MockWebSocket.CLOSED;
    this.onclose?.({ code, reason } as CloseEvent);
  }

  simulateError(): void {
    this.onerror?.(new Event('error'));
  }
}

const tick = () => new Promise((r) => setTimeout(r, 0));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => {
  MockWebSocket.instances = [];
  vi.stubGlobal('WebSocket', MockWebSocket);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function criarProvider() {
  return new DeepgramSttProvider({
    apiKey: 'dg-test',
    retryDelayMs: 1,
    connectTimeoutMs: 5000,
  });
}

async function startAberto(provider: DeepgramSttProvider): Promise<MockWebSocket> {
  const started = provider.start();
  await tick();
  const ws = MockWebSocket.instances[0];
  expect(ws).toBeDefined();
  ws.simulateOpen();
  await started;
  return ws;
}

describe('DeepgramSttProvider (sem rede real)', () => {
  it('erro sem chave: start rejeita sem tentar conectar', async () => {
    const provider = new DeepgramSttProvider({ apiKey: '' });
    await expect(provider.start()).rejects.toThrow(/DEEPGRAM_API_KEY/);
    expect(MockWebSocket.instances.length).toBe(0);
  });

  it('abre com os parâmetros endurecidos (nova-3, diarização, smart_format...)', async () => {
    const provider = criarProvider();
    const ws = await startAberto(provider);
    const url = new URL(ws.url);
    expect(url.hostname).toBe('api.deepgram.com');
    expect(url.searchParams.get('model')).toBe('nova-3');
    expect(url.searchParams.get('encoding')).toBe('linear16');
    expect(url.searchParams.get('sample_rate')).toBe('16000');
    expect(url.searchParams.get('channels')).toBe('1');
    expect(url.searchParams.get('interim_results')).toBe('true');
    expect(url.searchParams.get('punctuate')).toBe('true');
    expect(url.searchParams.get('smart_format')).toBe('true');
    expect(url.searchParams.get('diarize')).toBe('true');
    expect(url.searchParams.get('endpointing')).toBe('300');
    expect(url.searchParams.get('utterance_end_ms')).toBe('1000');
    expect(ws.protocols).toEqual({ headers: { Authorization: 'Token dg-test' } });
    await provider.stop();
  });

  it('usa DEEPGRAM_MODEL quando informado', async () => {
    const provider = new DeepgramSttProvider({ apiKey: 'dg-test', model: 'nova-2', retryDelayMs: 1 });
    const ws = await startAberto(provider);
    expect(new URL(ws.url).searchParams.get('model')).toBe('nova-2');
    await provider.stop();
  });

  it('parse de speakers: final traz speaker dominante, speakers[] e confidence', async () => {
    const provider = criarProvider();
    const finais: Array<{ text?: string; speaker?: number; speakers?: number[]; confidence?: number }> = [];
    const parciais: Array<{ text?: string; speaker?: number }> = [];
    provider.on('final', (e) => {
      if (e.type === 'final') finais.push(e);
    });
    provider.on('partial', (e) => {
      if (e.type === 'partial') parciais.push(e);
    });
    const ws = await startAberto(provider);

    ws.simulateMessage({
      is_final: false,
      channel: {
        alternatives: [
          { transcript: 'olá', words: [{ word: 'olá', speaker: 0 }] },
        ],
      },
    });
    ws.simulateMessage({
      is_final: true,
      channel: {
        alternatives: [
          {
            transcript: 'olá mundo',
            confidence: 0.92,
            words: [
              { word: 'olá', speaker: 0 },
              { word: 'mundo', speaker: 1 },
              { word: '!', speaker: 1 },
            ],
          },
        ],
      },
    });

    expect(parciais).toHaveLength(1);
    expect(parciais[0].speaker).toBe(0);
    expect(finais).toHaveLength(1);
    expect(finais[0].text).toBe('olá mundo');
    expect(finais[0].speaker).toBe(1); // dominante: 2 palavras do speaker 1
    expect(finais[0].speakers).toEqual([0, 1]);
    expect(finais[0].confidence).toBe(0.92);
    await provider.stop();
  });

  it('mensagem sem words não quebra e não inclui speaker', async () => {
    const provider = criarProvider();
    const finais: Array<{ speaker?: number; speakers?: number[] }> = [];
    provider.on('final', (e) => {
      if (e.type === 'final') finais.push(e);
    });
    const ws = await startAberto(provider);
    ws.simulateMessage({
      is_final: true,
      channel: { alternatives: [{ transcript: 'sem diarização', confidence: 0.8 }] },
    });
    expect(finais).toHaveLength(1);
    expect(finais[0].speaker).toBeUndefined();
    expect(finais[0].speakers).toBeUndefined();
    await provider.stop();
  });

  it('ignora mensagens Metadata e transcrições vazias', async () => {
    const provider = criarProvider();
    const handler = vi.fn();
    provider.on('final', handler);
    const ws = await startAberto(provider);
    ws.simulateMessage({ type: 'Metadata', request_id: 'abc' });
    ws.simulateMessage({ is_final: true, channel: { alternatives: [{ transcript: '' }] } });
    expect(handler).not.toHaveBeenCalled();
    await provider.stop();
  });

  it('falha de auth (close 4001) rejeita sem retry', async () => {
    const provider = criarProvider();
    const erros: Array<{ code?: string }> = [];
    provider.on('error', (e) => {
      if (e.type === 'error') erros.push(e.error);
    });
    const started = provider.start();
    await tick();
    MockWebSocket.instances[0].simulateClose(4001, 'Invalid credentials');
    await expect(started).rejects.toThrow(/chave inválida/);
    expect(MockWebSocket.instances.length).toBe(1);
    expect(erros[0]?.code).toBe('DEEPGRAM_AUTH_FAILED');
  });

  it('falha de créditos (close 4002) não retenta', async () => {
    const provider = criarProvider();
    const started = provider.start();
    await tick();
    MockWebSocket.instances[0].simulateClose(4002, 'Insufficient credits');
    await expect(started).rejects.toThrow(/créditos/);
    expect(MockWebSocket.instances.length).toBe(1);
  });

  it('erro transitório (close 1013) retenta e conecta na 2ª tentativa', async () => {
    const provider = criarProvider();
    const started = provider.start();
    await tick();
    MockWebSocket.instances[0].simulateClose(1013, 'Try again later');
    await sleep(20);
    expect(MockWebSocket.instances.length).toBe(2);
    MockWebSocket.instances[1].simulateOpen();
    await started;
    await provider.stop();
  });

  it('sendAudio descarta com segurança quando não conectado (sem lançar)', async () => {
    const provider = criarProvider();
    expect(() => provider.sendAudio(new Int16Array(160), 16000)).not.toThrow();
    const ws = await startAberto(provider);
    provider.sendAudio(new Int16Array(160), 16000);
    expect(ws.sent.length).toBe(1);
    await provider.stop();
    expect(() => provider.sendAudio(new Int16Array(160), 16000)).not.toThrow();
  });

  it('stop() é idempotente: emite close só uma vez', async () => {
    const provider = criarProvider();
    const closes: unknown[] = [];
    provider.on('close', (e) => closes.push(e));
    await startAberto(provider);
    await provider.stop();
    await provider.stop();
    expect(closes.length).toBe(1);
  });
});
