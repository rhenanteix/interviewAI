export type { Lang } from './lang.js';
export type {
  SttEvent,
  SttEventHandler,
  SttEventKind,
  SttFinalEvent,
  SttPartialEvent,
  SttProvider,
  SttProviderOptions,
  SttProviderType,
  TranslationEvent,
  TranslationEventHandler,
  TranslationEventKind,
  TranslationFinalEvent,
  TranslationOptions,
  TranslationPartialEvent,
  TranslationProvider,
} from './interfaces.js';
export { SimpleEventEmitter } from './event-emitter.js';
export { FakeSttProvider } from './fake-stt.js';
export { DeepgramSttProvider } from './deepgram-stt.js';
export { WhisperSttProvider } from './whisper-stt.js';
export { DemoStreamingTranslationProvider } from './streaming-translation.js';
export { FakeTranslationProvider } from './fake-translation.js';
export { translateDemo, detectDemoLang } from './demo-dictionary.js';
export { AnthropicTranslationProvider } from './anthropic-translation.js';
export { createSttProvider, createTranslationProvider, resolveSttConfig, resolveTranslationConfig, describeProviders } from './provider-factory.js';
export { NoopEmbeddingProvider, HttpEmbeddingProvider, resolveEmbeddingConfig, createEmbeddingProvider } from './embeddings.js';
export type { EmbeddingProvider, HttpEmbeddingConfig, ResolvedEmbeddingConfig } from './embeddings.js';
export type { SttProviderConfig, TranslationProviderConfig, ProviderStatus, ProvidersDescription, ResolvedSttConfig, ResolvedTranslationConfig } from './interfaces.js';
