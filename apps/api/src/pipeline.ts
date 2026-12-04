import { translateDemo, detectDemoLang } from '@interviewia/providers';
import type { Lang } from '@interviewia/providers';

export interface SttProvider { transcribe(audio: Uint8Array): Promise<{ text: string; lang: string }> }
export interface LlmProvider { translate(text: string, lang: string): Promise<string>; answer(text: string, context: string): Promise<string> }

const NO_CONTEXT: Record<string, string> = {
  'pt-BR': 'Não encontrei essa informação no seu contexto. Responda com base na sua experiência, sem inventar dados.',
  en: 'I did not find this in your context. Answer from your experience, without inventing facts.',
  es: 'No encontré esta información en tu contexto. Responde desde tu experiencia, sin inventar datos.',
};
const NO_COVERAGE: Record<string, string> = {
  'pt-BR': 'Seu contexto não cobre essa pergunta. Diga que não tem essa experiência registrada, sem inventar.',
  en: 'Your context does not cover this question. Say you do not have that experience on record, without inventing.',
  es: 'Tu contexto no cubre esta pregunta. Di que no tienes esa experiencia registrada, sin inventar.',
};
const GROUNDED: Record<string, (quotes: string) => string> = {
  'pt-BR': (q) => `Com base no seu contexto: ${q} — responda de forma objetiva, usando apenas esses fatos.`,
  en: (q) => `Based on your context: ${q} — answer objectively, using only these facts.`,
  es: (q) => `Según tu contexto: ${q} — responde de forma objetiva, usando solo estos hechos.`,
};

function words(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [];
}

/** Frases do contexto com maior sobreposição de palavras com a pergunta. */
export function groundedQuotes(question: string, context: string, max = 2): string[] {
  const qWords = new Set(words(question));
  if (!qWords.size || !context.trim()) return [];
  return context
    .split(/(?<=[.!?\n])\s+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => ({ s, score: words(s).filter((w) => qWords.has(w)).length }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, max)
    .map((x) => `“${x.s}”`);
}

export class MockLlm implements LlmProvider {
  async translate(text: string, lang: string) {
    const translated = translateDemo(text, lang as Lang) ?? text;
    return `[DEMO] ${translated}`;
  }
  async answer(text: string, context: string) {
    const lang = detectDemoLang(text) ?? 'pt-BR';
    if (!context.trim()) return `[DEMO] ${NO_CONTEXT[lang]}`;
    const quotes = groundedQuotes(text, context);
    if (!quotes.length) return `[DEMO] ${NO_COVERAGE[lang]}`;
    return `[DEMO] ${GROUNDED[lang](quotes.join(' '))}`;
  }
}
export async function processTurn(text: string, lang: string, context: string, provider: LlmProvider, mode: 'assist' | 'translate') {
  const start = performance.now(); const [translation, answer] = await Promise.all([provider.translate(text, lang), mode === 'assist' ? provider.answer(text, context) : Promise.resolve(null)]);
  return { translation, answer, latency_ms: Math.round(performance.now() - start) };
}
