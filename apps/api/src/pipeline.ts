import { translateDemo, detectDemoLang } from '@interviewia/providers';
import type { Lang } from '@interviewia/providers';

// Etapa 4 do piloto EN→PT-BR — segurança das respostas.
//
// Nível de cautela da sugestão (por sessão; padrão `strict`, o seguro):
//  - strict: sem cobertura no contexto, a resposta é a frase "não tenho
//    essa informação no meu perfil" (em EN, no piloto) — nada genérico,
//    nada inventado;
//  - balanced: sem cobertura, responde de forma genérica, mas marcada
//    como não verificada no perfil ("Not verified in my profile");
//  - loose: sem cobertura, responde de forma genérica sem o marcador —
//    ainda assim sem inventar experiência, formação, empregador ou data
//    específicos; qualquer afirmação factual continua exigindo fonte.
// Em todos os níveis, afirmações com fonte explícita no contexto são
// citadas (groundedQuotes) e marcadas como verificadas; sem fonte, a
// resposta sai marcada como não verificada (`verified: false`).
export type CautionLevel = 'strict' | 'balanced' | 'loose';
export const CAUTION_LEVELS: CautionLevel[] = ['strict', 'balanced', 'loose'];
export const DEFAULT_CAUTION: CautionLevel = 'strict';
export function parseCaution(value: unknown): CautionLevel {
  return value === 'balanced' || value === 'loose' ? value : 'strict';
}
export const CAUTION_BEHAVIOR: Record<CautionLevel, string> = {
  strict: 'Sem cobertura no contexto: responde "I don\'t have that information in my profile." e nada mais.',
  balanced: 'Sem cobertura no contexto: resposta genérica curta, marcada como "Not verified in my profile", sem inventar fatos.',
  loose: 'Sem cobertura no contexto: resposta genérica curta, sem inventar experiência, formação, empregador ou datas.',
};

/** Frase final (não instrução ao modelo) quando o contexto não cobre a pergunta. */
export const NO_COVERAGE_ANSWER: Record<string, string> = {
  'pt-BR': 'Não tenho essa informação no meu perfil.',
  en: "I don't have that information in my profile.",
  es: 'No tengo esa información en mi perfil.',
};

export interface AnswerOptions {
  caution?: CautionLevel;
}

/** Origem do contexto usado pela resposta (RAG/proveniência). */
export interface AnswerSource {
  kind: 'profile' | 'document';
  /** Rótulo legível da fonte (ex.: "profile context", nome do documento). */
  label: string;
  /** Trecho do contexto que fundamenta a resposta. */
  quote: string;
  documentId?: string;
  chunkIndex?: number;
}

export interface SttProvider { transcribe(audio: Uint8Array): Promise<{ text: string; lang: string }> }
export interface LlmProvider { translate(text: string, lang: string): Promise<string>; answer(text: string, context: string, opts?: AnswerOptions): Promise<string> }

const GROUNDED: Record<string, (quotes: string) => string> = {
  'pt-BR': (q) => `Com base no seu contexto: ${q} — responda de forma objetiva, usando apenas esses fatos.`,
  en: (q) => `Based on your context: ${q} — answer objectively, using only these facts.`,
  es: (q) => `Según tu contexto: ${q} — responde de forma objetiva, usando solo estos hechos.`,
};

function words(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []).filter((w) => !STOPWORDS.has(w));
}

// Palavras funcionais (EN/PT) e fillers: sem elas, "What is your
// experience with Rust?" casaria com qualquer frase com "with"/"your"
// e geraria falsa cobertura — a sugestão citaria o CV para uma pergunta
// que ele não cobre. Só palavras de conteúdo contam para o grounding.
const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'about', 'tell', 'what', 'when', 'where', 'which', 'who', 'whom', 'how', 'why',
  'this', 'that', 'these', 'those', 'there', 'here', 'have', 'has', 'had', 'are', 'was', 'were', 'been', 'being',
  'will', 'would', 'shall', 'should', 'can', 'could', 'may', 'might', 'must', 'you', 'your', 'yours', 'our', 'ours',
  'they', 'them', 'their', 'theirs', 'she', 'her', 'hers', 'him', 'his', 'its', 'from', 'into', 'your', 'does', 'did',
  'not', 'but', 'all', 'any', 'some', 'one', 'two', 'get', 'got', 'say', 'says', 'know', 'think', 'like', 'just',
  'more', 'most', 'other', 'than', 'then', 'too', 'very', 'also', 'now', 'please', 'yeah', 'uhm', 'hmm', 'uh',
  'o', 'a', 'os', 'as', 'um', 'uma', 'de', 'em', 'do', 'da', 'dos', 'das', 'para', 'com', 'por', 'que', 'se',
  'voce', 'eu', 'ele', 'ela', 'me', 'te', 'lhe', 'nos', 'vos', 'seu', 'sua', 'seus', 'suas', 'nosso', 'nossa',
  'sao', 'foi', 'foram', 'ser', 'estar', 'tem', 'tenho', 'como', 'quando', 'onde', 'quem', 'qual', 'quais',
  'mas', 'e', 'ou', 'nem', 'sobre', 'entre', 'sem', 'sob', 'pra', 'pro', 'num', 'numa', 'fale', 'fala', 'diga', 'conte',
]);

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

/** Fontes do contexto que fundamentam a resposta (perfil, por padrão). */
export function groundedSources(
  question: string,
  context: string,
  source: Omit<AnswerSource, 'quote'> = { kind: 'profile', label: 'profile context' },
): AnswerSource[] {
  return groundedQuotes(question, context).map((quote) => ({ ...source, quote }));
}

/** Cobertura da pergunta pelo contexto: há ao menos uma fonte explícita? */
export function answerCoverage(question: string, context: string): 'covered' | 'none' {
  return groundedQuotes(question, context).length > 0 ? 'covered' : 'none';
}

const GENERIC_SAFE: Record<string, string> = {
  'pt-BR': 'Posso falar de forma geral sobre minha experiência e minha forma de trabalhar.',
  en: 'I can speak generally about my background and how I approach this kind of work.',
  es: 'Puedo hablar en general sobre mi experiencia y mi forma de trabajar.',
};
const NOT_VERIFIED_PREFIX: Record<string, string> = {
  'pt-BR': '[Não verificado no meu perfil] ',
  en: '[Not verified in my profile] ',
  es: '[No verificado en mi perfil] ',
};

export class MockLlm implements LlmProvider {
  async translate(text: string, lang: string) {
    const translated = translateDemo(text, lang as Lang) ?? text;
    return `[DEMO] ${translated}`;
  }
  async answer(text: string, context: string, opts: AnswerOptions = {}) {
    const lang = detectDemoLang(text) ?? 'pt-BR';
    const caution = parseCaution(opts.caution ?? DEFAULT_CAUTION);
    if (!context.trim()) return `[DEMO] ${NO_COVERAGE_ANSWER[lang]}`;
    const quotes = groundedQuotes(text, context);
    if (!quotes.length) {
      // Sem cobertura: nunca inventar experiência ou formação. O nível
      // de cautela decide só o quanto de resposta genérica é permitido.
      if (caution === 'strict') return `[DEMO] ${NO_COVERAGE_ANSWER[lang]}`;
      if (caution === 'balanced')
        return `[DEMO] ${NOT_VERIFIED_PREFIX[lang]}${NO_COVERAGE_ANSWER[lang]} ${GENERIC_SAFE[lang]}`;
      return `[DEMO] ${GENERIC_SAFE[lang]}`;
    }
    return `[DEMO] ${GROUNDED[lang](quotes.join(' '))}`;
  }
}
export async function processTurn(
  text: string,
  lang: string,
  context: string,
  provider: LlmProvider,
  mode: 'assist' | 'translate',
  opts: { caution?: CautionLevel; sources?: AnswerSource[] } = {},
) {
  const caution = parseCaution(opts.caution ?? DEFAULT_CAUTION);
  const sources = opts.sources ?? groundedSources(text, context);
  const coverage = sources.length > 0 ? ('covered' as const) : ('none' as const);
  const start = performance.now();
  const [translation, answer] = await Promise.all([
    provider.translate(text, lang),
    mode === 'assist' ? provider.answer(text, context, { caution }) : Promise.resolve(null),
  ]);
  return {
    translation,
    answer,
    latency_ms: Math.round(performance.now() - start),
    sources,
    coverage,
    verified: coverage === 'covered',
    caution,
  };
}
