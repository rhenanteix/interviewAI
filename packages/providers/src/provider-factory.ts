import type { SttProvider } from './interfaces.js';
import { DeepgramSttProvider } from './deepgram-stt.js';
import { FakeSttProvider } from './fake-stt.js';
import { WhisperSttProvider } from './whisper-stt.js';
import type {
  ProvidersDescription,
  ResolvedSttConfig,
  ResolvedTranslationConfig,
  SttProviderConfig,
} from './interfaces.js';
import type { TranslationProvider } from './interfaces.js';
import { AnthropicTranslationProvider } from './anthropic-translation.js';
import { FakeTranslationProvider } from './fake-translation.js';
import type { TranslationProviderConfig } from './interfaces.js';

/**
 * Auto-detecção de providers a partir do ambiente.
 *
 * Prioridade STT: DEEPGRAM_API_KEY presente -> 'deepgram';
 * senão WHISPER_URL -> 'whisper'; senão 'fake' (modo demo).
 * Prioridade tradução: ANTHROPIC_API_KEY presente -> 'anthropic'; senão 'demo'.
 *
 * Overrides STT_PROVIDER / TRANSLATION_PROVIDER forçam o tipo, mas se o tipo
 * forçado exigir uma chave/URL ausente, o fallback é o provider demo ('fake'
 * / 'demo') com `reason` explicando — nunca lança erro no boot.
 */

function clean(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function fakeStt(reason: string): ResolvedSttConfig {
  return { type: 'fake', reason };
}

function demoTranslation(reason: string): ResolvedTranslationConfig {
  return { type: 'demo', reason };
}

export function resolveSttConfig(env: NodeJS.ProcessEnv = process.env): ResolvedSttConfig {
  const deepgramApiKey = clean(env.DEEPGRAM_API_KEY);
  const whisperUrl = clean(env.WHISPER_URL);
  const override = clean(env.STT_PROVIDER)?.toLowerCase();

  if (override === 'deepgram') {
    if (deepgramApiKey) {
      return { type: 'deepgram', deepgramApiKey, reason: 'STT_PROVIDER=deepgram' };
    }
    return fakeStt('STT_PROVIDER=deepgram solicitado, mas DEEPGRAM_API_KEY ausente; usando fake.');
  }
  if (override === 'whisper') {
    if (whisperUrl) {
      return { type: 'whisper', whisperUrl, reason: 'STT_PROVIDER=whisper' };
    }
    return fakeStt('STT_PROVIDER=whisper solicitado, mas WHISPER_URL ausente; usando fake.');
  }
  if (override === 'fake') {
    return fakeStt('STT_PROVIDER=fake');
  }
  if (override !== undefined) {
    // Override inválido: ignora e segue a auto-detecção (nunca quebra o boot).
    if (deepgramApiKey) {
      return {
        type: 'deepgram',
        deepgramApiKey,
        reason: `STT_PROVIDER=${override} inválido; DEEPGRAM_API_KEY presente, usando deepgram.`,
      };
    }
    if (whisperUrl) {
      return {
        type: 'whisper',
        whisperUrl,
        reason: `STT_PROVIDER=${override} inválido; WHISPER_URL presente, usando whisper.`,
      };
    }
    return fakeStt(
      `STT_PROVIDER=${override} inválido; nenhuma chave/URL configurada, usando fake.`,
    );
  }

  if (deepgramApiKey) {
    return { type: 'deepgram', deepgramApiKey, reason: 'DEEPGRAM_API_KEY presente' };
  }
  if (whisperUrl) {
    return { type: 'whisper', whisperUrl, reason: 'WHISPER_URL presente' };
  }
  return fakeStt('Nenhuma chave/URL de STT configurada; usando fake (modo demo).');
}

export function resolveTranslationConfig(
  env: NodeJS.ProcessEnv = process.env,
): ResolvedTranslationConfig {
  const anthropicApiKey = clean(env.ANTHROPIC_API_KEY);
  const model = clean(env.ANTHROPIC_MODEL);
  const override = clean(env.TRANSLATION_PROVIDER)?.toLowerCase();

  if (override === 'anthropic') {
    if (anthropicApiKey) {
      return { type: 'anthropic', anthropicApiKey, model, reason: 'TRANSLATION_PROVIDER=anthropic' };
    }
    return demoTranslation(
      'TRANSLATION_PROVIDER=anthropic solicitado, mas ANTHROPIC_API_KEY ausente; usando demo.',
    );
  }
  if (override === 'demo') {
    return demoTranslation('TRANSLATION_PROVIDER=demo');
  }
  if (override !== undefined) {
    if (anthropicApiKey) {
      return {
        type: 'anthropic',
        anthropicApiKey,
        model,
        reason: `TRANSLATION_PROVIDER=${override} inválido; ANTHROPIC_API_KEY presente, usando anthropic.`,
      };
    }
    return demoTranslation(
      `TRANSLATION_PROVIDER=${override} inválido; ANTHROPIC_API_KEY ausente, usando demo.`,
    );
  }

  if (anthropicApiKey) {
    return { type: 'anthropic', anthropicApiKey, model, reason: 'ANTHROPIC_API_KEY presente' };
  }
  return demoTranslation('ANTHROPIC_API_KEY ausente; usando demo.');
}

export function describeProviders(env: NodeJS.ProcessEnv = process.env): ProvidersDescription {
  const stt = resolveSttConfig(env);
  const translation = resolveTranslationConfig(env);
  return {
    stt: { type: stt.type, configured: stt.type !== 'fake', reason: stt.reason },
    translation: {
      type: translation.type,
      configured: translation.type !== 'demo',
      reason: translation.reason,
    },
    // Diarização só existe no Deepgram (diarize=true no listen).
    diarization: stt.type === 'deepgram',
    embeddings: 'noop',
  };
}

export function createSttProvider(config: SttProviderConfig): SttProvider {
  switch (config.type) {
    case 'deepgram':
      return new DeepgramSttProvider({
        apiKey: config.deepgramApiKey,
        language: config.language,
        sampleRate: config.sampleRate,
      });
    case 'whisper':
      return new WhisperSttProvider({
        whisperUrl: config.whisperUrl,
        language: config.language,
        sampleRate: config.sampleRate,
      });
    case 'fake':
    default:
      return new FakeSttProvider({
        fixturePath: config.fixturePath,
        language: config.language,
        sampleRate: config.sampleRate,
      });
  }
}

export function createTranslationProvider(config: TranslationProviderConfig): TranslationProvider {
  switch (config.type) {
    case 'anthropic':
      return new AnthropicTranslationProvider({
        apiKey: config.anthropicApiKey,
        model: config.model,
      });
    case 'demo':
    default:
      return new FakeTranslationProvider(config.debounceMs);
  }
}
