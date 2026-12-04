import type { Lang } from './lang.js';

// Dicionário demo (sem chaves, sem rede) — frases comuns de entrevista.
// Usado por FakeTranslationProvider e por MockLlm, para os dois falarem
// a mesma coisa. Não é tradução real: fora da lista, o chamador marca
// explicitamente como simulado ([lang] / [DEMO]).
// A detecção de idioma é por palavras-chave e só desempata casos claros.

type LangKey = 'pt-BR' | 'en' | 'es';

const PHRASES: Array<{ pt: string; en: string; es: string }> = [
  { pt: 'olá', en: 'hello', es: 'hola' },
  { pt: 'bom dia', en: 'good morning', es: 'buenos días' },
  { pt: 'boa tarde', en: 'good afternoon', es: 'buenas tardes' },
  { pt: 'boa noite', en: 'good evening', es: 'buenas noches' },
  { pt: 'obrigado', en: 'thank you', es: 'gracias' },
  { pt: 'obrigada', en: 'thank you', es: 'gracias' },
  { pt: 'obrigado pela oportunidade', en: 'thank you for the opportunity', es: 'gracias por la oportunidad' },
  { pt: 'conte-me sobre você', en: 'tell me about yourself', es: 'cuéntame sobre ti' },
  { pt: 'fale sobre você', en: 'tell me about yourself', es: 'háblame de ti' },
  { pt: 'quais são seus pontos fortes', en: 'what are your strengths', es: 'cuáles son tus fortalezas' },
  { pt: 'quais são seus pontos fracos', en: 'what are your weaknesses', es: 'cuáles son tus debilidades' },
  { pt: 'por que você quer trabalhar aqui', en: 'why do you want to work here', es: 'por qué quieres trabajar aquí' },
  { pt: 'por que devo contratar você', en: 'why should I hire you', es: 'por qué debería contratarte' },
  { pt: 'qual é a sua pretensão salarial', en: 'what is your salary expectation', es: 'cuál es tu pretensión salarial' },
  { pt: 'onde você se vê em cinco anos', en: 'where do you see yourself in five years', es: 'dónde te ves en cinco años' },
  { pt: 'como você lida com pressão', en: 'how do you handle pressure', es: 'cómo manejas la presión' },
  { pt: 'qual foi seu maior desafio', en: 'what was your biggest challenge', es: 'cuál fue tu mayor desafío' },
  { pt: 'me conte sobre um projeto', en: 'tell me about a project', es: 'cuéntame sobre un proyecto' },
  { pt: 'qual é a sua experiência', en: 'what is your experience', es: 'cuál es tu experiencia' },
  { pt: 'você tem alguma pergunta', en: 'do you have any questions', es: 'tienes alguna pregunta' },
  { pt: 'entrevista', en: 'interview', es: 'entrevista' },
  { pt: 'técnico', en: 'technical', es: 'técnico' },
  { pt: 'trabalho em equipe', en: 'teamwork', es: 'trabajo en equipo' },
  { pt: 'experiência anterior', en: 'previous experience', es: 'experiencia anterior' },
  { pt: 'sim', en: 'yes', es: 'sí' },
  { pt: 'não', en: 'no', es: 'no' },
];

const WORDS: Record<LangKey, Record<string, string>> = {
  'pt-BR': { hello: 'olá', interview: 'entrevista', technical: 'técnico', 'thank you': 'obrigado', 'good morning': 'bom dia' },
  en: { 'olá': 'hello', entrevista: 'interview', 'técnico': 'technical', obrigado: 'thank you', obrigada: 'thank you', 'bom dia': 'good morning' },
  es: { 'olá': 'hola', entrevista: 'entrevista', 'técnico': 'técnico', obrigado: 'gracias', obrigada: 'gracias', 'bom dia': 'buenos días' },
};

const LANG_MARKERS: Array<{ lang: LangKey; words: string[] }> = [
  { lang: 'pt-BR', words: ['você', 'obrigado', 'obrigada', 'entrevista', 'trabalho', 'experiência', 'não', 'sim', 'porque', 'sobre'] },
  { lang: 'en', words: ['you', 'your', 'about', 'experience', 'interview', 'tell', 'what', 'why', 'strengths', 'team'] },
  { lang: 'es', words: ['usted', 'gracias', 'entrevista', 'experiencia', 'trabajo', 'cuéntame', 'por qué', 'tienes', 'sobre'] },
];

export function detectDemoLang(text: string): LangKey | null {
  const lower = ` ${text.toLowerCase()} `;
  let best: LangKey | null = null;
  let bestScore = 0;
  for (const { lang, words } of LANG_MARKERS) {
    const score = words.filter((w) => lower.includes(` ${w} `) || lower.includes(` ${w},`) || lower.includes(` ${w}.`) || lower.includes(` ${w}?`)).length;
    if (score > bestScore) { bestScore = score; best = lang; }
  }
  return bestScore > 0 ? best : null;
}

function normalize(text: string): string {
  return text.trim().toLowerCase().replace(/[?.!,;:\s]+$/g, '');
}

/** Traduz com o dicionário demo. Retorna null quando não há tradução conhecida. */
export function translateDemo(text: string, targetLang: Lang): string | null {
  const target = targetLang as LangKey;
  const norm = normalize(text);
  const sourceLang: LangKey = (detectDemoLang(text) ?? 'pt-BR') as LangKey;
  if (sourceLang === target) return text;
  const fromKey: 'pt' | 'en' | 'es' = sourceLang === 'pt-BR' ? 'pt' : sourceLang;
  const toKey: 'pt' | 'en' | 'es' = target === 'pt-BR' ? 'pt' : target;
  for (const p of PHRASES) {
    if (normalize(p[fromKey]) === norm) return p[toKey];
  }
  // Tradução palavra por palavra (só quando todas as palavras são conhecidas).
  const words = norm.split(/\s+/);
  const dict = WORDS[target];
  const translated = words.map((w) => dict[w]);
  if (translated.every(Boolean)) return translated.join(' ');
  return null;
}
