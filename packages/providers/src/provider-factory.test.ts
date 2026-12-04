import { describe, expect, it } from 'vitest';
import {
  createSttProvider,
  createTranslationProvider,
  describeProviders,
  resolveSttConfig,
  resolveTranslationConfig,
} from './provider-factory.js';
import { DeepgramSttProvider } from './deepgram-stt.js';
import { WhisperSttProvider } from './whisper-stt.js';
import { FakeSttProvider } from './fake-stt.js';
import { AnthropicTranslationProvider } from './anthropic-translation.js';
import { FakeTranslationProvider } from './fake-translation.js';

describe('resolveSttConfig — prioridade e fallback seguro', () => {
  it('sem nenhuma chave/URL -> fake com reason', () => {
    const config = resolveSttConfig({});
    expect(config.type).toBe('fake');
    expect(config.reason).toMatch(/fake/i);
  });

  it('DEEPGRAM_API_KEY presente -> deepgram', () => {
    const config = resolveSttConfig({ DEEPGRAM_API_KEY: 'dg-test' });
    expect(config.type).toBe('deepgram');
    expect(config.deepgramApiKey).toBe('dg-test');
  });

  it('deepgram tem prioridade sobre whisper', () => {
    const config = resolveSttConfig({
      DEEPGRAM_API_KEY: 'dg-test',
      WHISPER_URL: 'http://localhost:8080/inference',
    });
    expect(config.type).toBe('deepgram');
  });

  it('só WHISPER_URL -> whisper', () => {
    const config = resolveSttConfig({ WHISPER_URL: 'http://localhost:8080/inference' });
    expect(config.type).toBe('whisper');
    expect(config.whisperUrl).toBe('http://localhost:8080/inference');
  });

  it('chave vazia ou só espaços conta como ausente', () => {
    expect(resolveSttConfig({ DEEPGRAM_API_KEY: '   ' }).type).toBe('fake');
    expect(resolveSttConfig({ WHISPER_URL: '  ' }).type).toBe('fake');
    expect(
      resolveSttConfig({ DEEPGRAM_API_KEY: '  dg-test  ' }).deepgramApiKey,
    ).toBe('dg-test');
  });

  it('override STT_PROVIDER=whisper com URL presente -> whisper', () => {
    const config = resolveSttConfig({
      STT_PROVIDER: 'whisper',
      DEEPGRAM_API_KEY: 'dg-test',
      WHISPER_URL: 'http://localhost:8080/inference',
    });
    expect(config.type).toBe('whisper');
  });

  it('override STT_PROVIDER=deepgram sem chave -> fake com reason (nunca lança)', () => {
    const config = resolveSttConfig({ STT_PROVIDER: 'deepgram' });
    expect(config.type).toBe('fake');
    expect(config.reason).toMatch(/DEEPGRAM_API_KEY ausente/);
  });

  it('override STT_PROVIDER=whisper sem URL -> fake com reason', () => {
    const config = resolveSttConfig({ STT_PROVIDER: 'whisper', DEEPGRAM_API_KEY: 'dg-test' });
    expect(config.type).toBe('fake');
    expect(config.reason).toMatch(/WHISPER_URL ausente/);
  });

  it('override STT_PROVIDER=fake força fake mesmo com chave', () => {
    const config = resolveSttConfig({ STT_PROVIDER: 'fake', DEEPGRAM_API_KEY: 'dg-test' });
    expect(config.type).toBe('fake');
  });

  it('override inválido cai na auto-detecção sem lançar', () => {
    expect(resolveSttConfig({ STT_PROVIDER: 'invalido' }).type).toBe('fake');
    expect(
      resolveSttConfig({ STT_PROVIDER: 'invalido', DEEPGRAM_API_KEY: 'dg-test' }).type,
    ).toBe('deepgram');
  });
});

describe('resolveTranslationConfig — prioridade e fallback seguro', () => {
  it('sem chave -> demo com reason', () => {
    const config = resolveTranslationConfig({});
    expect(config.type).toBe('demo');
    expect(config.reason).toMatch(/demo/i);
  });

  it('ANTHROPIC_API_KEY presente -> anthropic', () => {
    const config = resolveTranslationConfig({ ANTHROPIC_API_KEY: 'sk-test' });
    expect(config.type).toBe('anthropic');
    expect(config.anthropicApiKey).toBe('sk-test');
  });

  it('chave vazia conta como ausente', () => {
    expect(resolveTranslationConfig({ ANTHROPIC_API_KEY: '   ' }).type).toBe('demo');
  });

  it('override TRANSLATION_PROVIDER=anthropic sem chave -> demo com reason', () => {
    const config = resolveTranslationConfig({ TRANSLATION_PROVIDER: 'anthropic' });
    expect(config.type).toBe('demo');
    expect(config.reason).toMatch(/ANTHROPIC_API_KEY ausente/);
  });

  it('override TRANSLATION_PROVIDER=demo força demo mesmo com chave', () => {
    const config = resolveTranslationConfig({
      TRANSLATION_PROVIDER: 'demo',
      ANTHROPIC_API_KEY: 'sk-test',
    });
    expect(config.type).toBe('demo');
  });

  it('modelo via ANTHROPIC_MODEL é repassado (aparado)', () => {
    const config = resolveTranslationConfig({
      ANTHROPIC_API_KEY: 'sk-test',
      ANTHROPIC_MODEL: '  claude-x  ',
    });
    expect(config.model).toBe('claude-x');
  });
});

describe('describeProviders', () => {
  it('sem chaves: stt fake não configurado, tradução demo, sem diarização', () => {
    const desc = describeProviders({});
    expect(desc.stt).toEqual(
      expect.objectContaining({ type: 'fake', configured: false }),
    );
    expect(desc.translation).toEqual(
      expect.objectContaining({ type: 'demo', configured: false }),
    );
    expect(desc.diarization).toBe(false);
    expect(desc.embeddings).toBe('noop');
  });

  it('com chaves: deepgram configurado com diarização, anthropic configurado', () => {
    const desc = describeProviders({
      DEEPGRAM_API_KEY: 'dg-test',
      ANTHROPIC_API_KEY: 'sk-test',
    });
    expect(desc.stt.configured).toBe(true);
    expect(desc.stt.type).toBe('deepgram');
    expect(desc.translation.configured).toBe(true);
    expect(desc.translation.type).toBe('anthropic');
    expect(desc.diarization).toBe(true);
  });

  it('whisper não tem diarização', () => {
    const desc = describeProviders({ WHISPER_URL: 'http://localhost:8080/inference' });
    expect(desc.stt.type).toBe('whisper');
    expect(desc.diarization).toBe(false);
  });
});

describe('createSttProvider / createTranslationProvider — compatibilidade', () => {
  it('cria FakeSttProvider para fake', () => {
    expect(createSttProvider({ type: 'fake' })).toBeInstanceOf(FakeSttProvider);
  });

  it('cria DeepgramSttProvider para deepgram', () => {
    expect(createSttProvider({ type: 'deepgram', deepgramApiKey: 'dg-test' })).toBeInstanceOf(
      DeepgramSttProvider,
    );
  });

  it('cria WhisperSttProvider para whisper', () => {
    expect(
      createSttProvider({ type: 'whisper', whisperUrl: 'http://localhost:8080/inference' }),
    ).toBeInstanceOf(WhisperSttProvider);
  });

  it('cria FakeTranslationProvider para demo', () => {
    expect(createTranslationProvider({ type: 'demo' })).toBeInstanceOf(FakeTranslationProvider);
  });

  it('cria AnthropicTranslationProvider para anthropic', () => {
    expect(
      createTranslationProvider({ type: 'anthropic', anthropicApiKey: 'sk-test' }),
    ).toBeInstanceOf(AnthropicTranslationProvider);
  });

  it('resolve + create funcionam juntos sem chaves (modo demo)', () => {
    const stt = createSttProvider(resolveSttConfig({}));
    const translation = createTranslationProvider(resolveTranslationConfig({}));
    expect(stt).toBeInstanceOf(FakeSttProvider);
    expect(translation).toBeInstanceOf(FakeTranslationProvider);
  });
});
