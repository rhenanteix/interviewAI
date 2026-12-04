/**
 * Textos da landing — pt-BR primeiro, com en / es / zh-CN.
 *
 * O dicionário é tipado a partir do pt-BR (`Messages = typeof ptBR`):
 * faltar uma chave em outro idioma é erro de typecheck, não de runtime.
 * Os preços e limites dos planos espelham `apps/api/src/billing.ts`
 * (PLANS) — não inventar valores novos aqui.
 */

export type Locale = 'pt-BR' | 'en' | 'es' | 'zh-CN';

export const LOCALES: { value: Locale; label: string }[] = [
  { value: 'pt-BR', label: 'Português' },
  { value: 'en', label: 'English' },
  { value: 'es', label: 'Español' },
  { value: 'zh-CN', label: '中文' },
];

export const CONSOLE_URL = '/app/';
export const STORAGE_KEY = 'interviewia-locale';
export const DEFAULT_LOCALE: Locale = 'pt-BR';

export function resolveLocale(value: string | null | undefined): Locale {
  return value === 'en' || value === 'es' || value === 'zh-CN' ? value : 'pt-BR';
}

/**
 * Conteúdo fixo da demonstração (fluxo EN → PT-BR). Não é traduzido:
 * ele mostra o fluxo real de uma entrevista em inglês com tradução
 * para português — a demonstração é a mesma em todos os idiomas.
 */
export const DEMO_SCRIPT = {
  question: 'How do you approach complex technical challenges?',
  translation: 'Como você aborda desafios técnicos complexos?',
  suggestion: 'Start by framing the problem, explain your process, and highlight the results.',
} as const;

const ptBR = {
  nav: {
    features: 'Recursos',
    how: 'Como funciona',
    plans: 'Planos',
    faq: 'Perguntas frequentes',
    openConsole: 'Abrir console',
    language: 'Idioma',
  },
  hero: {
    eyebrow: 'InterviewIA · Copiloto multilíngue',
    titleA: 'Sua voz.',
    titleB: 'Todas as fronteiras.',
    subtitle:
      'Entenda entrevistas e reuniões em outro idioma e receba sugestões de resposta com base no seu CV — em tempo real, no navegador.',
    ctaPrimary: 'Abrir console',
    ctaSecondary: 'Ver como funciona',
    proofTranscription: 'Transcrição em tempo real',
    proofTranslation: 'Tradução ao vivo',
    proofSuggestion: 'Sugestão com fontes',
  },
  demo: {
    live: 'Sessão ao vivo',
    direction: 'EN → PT-BR',
    badge: 'Demonstração simulada',
    play: 'Reproduzir demonstração',
    pause: 'Pausar',
    replay: 'Ver de novo',
    stepQuestion: 'Pergunta · inglês',
    stepTranscript: 'Transcrição',
    stepTranslation: 'Tradução · português',
    stepSuggestion: 'Sugestão · inglês',
    source: 'Fonte: CV — Experiência',
    note: 'Exemplo sem áudio real. No console, a transcrição usa o microfone ou o áudio de uma aba, sempre com o seu consentimento.',
  },
  features: {
    eyebrow: 'Recursos',
    title: 'Tudo para acompanhar a conversa.',
    subtitle: 'Recursos reais, funcionando no console hoje — sem prometer o que ainda não existe.',
    items: [
      {
        icon: 'STT',
        title: 'Transcrição em tempo real',
        description:
          'Áudio transcrito na hora com Deepgram Nova-3. Sem chave configurada, o modo demo simula a transcrição.',
      },
      {
        icon: '⇄',
        title: 'Tradução ao vivo',
        description: 'Tradução para português, inglês ou espanhol enquanto a conversa acontece.',
      },
      {
        icon: '✦',
        title: 'Sugestão com fontes',
        description:
          'Respostas curtas baseadas no seu CV e documentos, citando a fonte. Três níveis de cautela: sem cobertura, a IA diz que não sabe.',
      },
      {
        icon: '✓',
        title: 'Consentimento antes de capturar',
        description:
          'Nada é capturado sem o seu consentimento explícito. Revogar encerra as sessões ativas.',
      },
      {
        icon: '◷',
        title: 'Métricas de cada sessão',
        description:
          'Latência por turno — transcrição, tradução e resposta — reconexões e áudio perdido, com relatório em JSON.',
      },
      {
        icon: '▤',
        title: 'Limites de plano aplicados',
        description:
          'Sessões, minutos de áudio, documentos e agentes medidos por mês. Ao atingir o limite, o console avisa e sugere o upgrade.',
      },
    ],
  },
  how: {
    eyebrow: 'Como funciona',
    title: 'Comece em três passos.',
    subtitle: 'Do cadastro à primeira sessão ao vivo em poucos minutos.',
    steps: [
      {
        title: 'Crie seu perfil',
        description:
          'Cadastre-se no console e envie seu CV e documentos. Eles viram o contexto das sugestões.',
      },
      {
        title: 'Compartilhe o áudio',
        description:
          'Escolha o idioma de destino e capture pelo microfone ou pelo áudio de uma aba do navegador — sempre com consentimento.',
      },
      {
        title: 'Acompanhe ao vivo',
        description:
          'Transcrição, tradução e sugestão aparecem no console em tempo real, com as fontes de cada resposta.',
      },
    ],
  },
  plans: {
    eyebrow: 'Planos',
    title: 'Comece grátis. Cresça quando precisar.',
    subtitle: 'Preços em reais, por mês. Cancele quando quiser — você volta ao plano Free.',
    period: '/mês',
    popular: 'Mais popular',
    footnote:
      'A assinatura é gerenciada no console e a cobrança usa Stripe quando configurado. Os limites valem por mês e são aplicados no console.',
    items: [
      {
        id: 'free',
        name: 'Free',
        price: 'R$ 0',
        tagline: 'Para testar o copiloto',
        cta: 'Começar grátis',
        featured: false,
        features: [
          '5 sessões por mês',
          '30 minutos de áudio por mês',
          '3 documentos de contexto',
          '1 agente (perfil)',
        ],
      },
      {
        id: 'pro',
        name: 'Pro',
        price: 'R$ 49',
        tagline: 'Para entrevistas e reuniões frequentes',
        cta: 'Assinar o Pro',
        featured: true,
        features: [
          '100 sessões por mês',
          '600 minutos de áudio por mês',
          '50 documentos de contexto',
          '5 agentes',
        ],
      },
      {
        id: 'teams',
        name: 'Teams',
        price: 'R$ 149',
        tagline: 'Para equipes que entrevistam juntas',
        cta: 'Assinar o Teams',
        featured: false,
        features: [
          '1.000 sessões por mês',
          '5.000 minutos de áudio por mês',
          '500 documentos de contexto',
          '25 agentes',
        ],
      },
    ],
  },
  privacy: {
    eyebrow: 'LGPD · Privacidade',
    title: 'Seus dados, sob o seu controle.',
    intro: 'A InterviewIA foi desenhada para a LGPD: nada é capturado ou guardado sem a sua decisão.',
    items: [
      {
        title: 'Consentimento explícito',
        description:
          'A captura de áudio só começa depois do seu consentimento, registrado com a versão da política.',
      },
      {
        title: 'Áudio não armazenado',
        description: 'O áudio é processado em tempo real e não é gravado por padrão.',
      },
      {
        title: 'Exportação e exclusão',
        description: 'Exporte todos os seus dados ou apague a conta por completo no console.',
      },
      {
        title: 'Revogação imediata',
        description: 'Revogar o consentimento encerra as sessões ativas na hora.',
      },
    ],
  },
  faq: {
    eyebrow: 'Perguntas frequentes',
    title: 'Dúvidas frequentes.',
    items: [
      {
        q: 'Preciso instalar alguma coisa?',
        a: 'Não. O console roda no navegador. A extensão do Chrome é opcional e só serve para capturar o áudio de uma aba.',
      },
      {
        q: 'Funciona com Google Meet, Zoom ou Teams?',
        a: 'Não há integração direta com essas plataformas. Você compartilha o áudio da aba do navegador ou usa o microfone — o que funciona em qualquer reunião aberta no navegador.',
      },
      {
        q: 'O áudio das minhas reuniões é gravado?',
        a: 'Não por padrão. O áudio é processado em tempo real para transcrever e traduzir, e não é armazenado. Você pode revogar o consentimento a qualquer momento.',
      },
      {
        q: 'O que acontece sem as chaves de API?',
        a: 'O console entra em modo demo: transcrição, tradução e respostas são simuladas para você testar o fluxo, sem custo e sem chaves.',
      },
      {
        q: 'Como funcionam os limites dos planos?',
        a: 'Cada plano tem limites mensais de sessões, minutos de áudio, documentos e agentes. Ao atingir um limite, o console avisa e sugere o upgrade — nada é cobrado sem a sua assinatura.',
      },
      {
        q: 'Posso cancelar quando quiser?',
        a: 'Sim. O cancelamento é feito no console e a conta volta ao plano Free, sem multa.',
      },
    ],
  },
  cta: {
    title: 'Pronto para entender tudo, em qualquer idioma?',
    subtitle: 'Abra o console, crie seu perfil e faça uma primeira sessão em modo demo — sem cartão.',
    button: 'Abrir console',
  },
  footer: {
    note: 'InterviewIA — copiloto multilíngue para entrevistas e reuniões.',
    demo: 'Em modo demo, sem chaves configuradas, as respostas são simuladas.',
    rights: '© 2026 InterviewIA',
  },
};

export type Messages = typeof ptBR;

const en: Messages = {
  nav: {
    features: 'Features',
    how: 'How it works',
    plans: 'Plans',
    faq: 'FAQ',
    openConsole: 'Open console',
    language: 'Language',
  },
  hero: {
    eyebrow: 'InterviewIA · Multilingual copilot',
    titleA: 'Your voice.',
    titleB: 'Every border.',
    subtitle:
      'Understand interviews and meetings in another language and get reply suggestions based on your CV — in real time, in the browser.',
    ctaPrimary: 'Open console',
    ctaSecondary: 'See how it works',
    proofTranscription: 'Real-time transcription',
    proofTranslation: 'Live translation',
    proofSuggestion: 'Sourced suggestions',
  },
  demo: {
    live: 'Live session',
    direction: 'EN → PT-BR',
    badge: 'Simulated demo',
    play: 'Play demo',
    pause: 'Pause',
    replay: 'Replay',
    stepQuestion: 'Question · English',
    stepTranscript: 'Transcription',
    stepTranslation: 'Translation · Portuguese',
    stepSuggestion: 'Suggestion · English',
    source: 'Source: CV — Experience',
    note: 'Example with no real audio. In the console, transcription uses your microphone or a browser tab’s audio, always with your consent.',
  },
  features: {
    eyebrow: 'Features',
    title: 'Everything you need to follow the conversation.',
    subtitle: 'Real features, working in the console today — nothing promised that doesn’t exist yet.',
    items: [
      {
        icon: 'STT',
        title: 'Real-time transcription',
        description:
          'Audio transcribed as it happens with Deepgram Nova-3. With no key configured, demo mode simulates transcription.',
      },
      {
        icon: '⇄',
        title: 'Live translation',
        description: 'Translation into Portuguese, English or Spanish while the conversation happens.',
      },
      {
        icon: '✦',
        title: 'Suggestions with sources',
        description:
          'Short answers based on your CV and documents, citing the source. Three caution levels: with no coverage, the AI says it doesn’t know.',
      },
      {
        icon: '✓',
        title: 'Consent before capture',
        description: 'Nothing is captured without your explicit consent. Revoking it ends active sessions.',
      },
      {
        icon: '◷',
        title: 'Session metrics',
        description:
          'Per-turn latency — transcription, translation and answer — reconnects and lost audio, with a JSON report.',
      },
      {
        icon: '▤',
        title: 'Enforced plan limits',
        description:
          'Sessions, audio minutes, documents and agents measured monthly. When you hit a limit, the console tells you and suggests an upgrade.',
      },
    ],
  },
  how: {
    eyebrow: 'How it works',
    title: 'Start in three steps.',
    subtitle: 'From sign-up to your first live session in a few minutes.',
    steps: [
      {
        title: 'Create your profile',
        description: 'Sign up in the console and upload your CV and documents. They become the context for suggestions.',
      },
      {
        title: 'Share the audio',
        description:
          'Pick the target language and capture from the microphone or a browser tab’s audio — always with consent.',
      },
      {
        title: 'Follow it live',
        description:
          'Transcription, translation and suggestions appear in the console in real time, with the source of each answer.',
      },
    ],
  },
  plans: {
    eyebrow: 'Plans',
    title: 'Start free. Grow when you need to.',
    subtitle: 'Prices in Brazilian reais, per month. Cancel anytime — you go back to the Free plan.',
    period: '/month',
    popular: 'Most popular',
    footnote:
      'Subscriptions are managed in the console and billing uses Stripe when configured. Limits apply per month and are enforced in the console.',
    items: [
      {
        id: 'free',
        name: 'Free',
        price: 'R$ 0',
        tagline: 'To try the copilot',
        cta: 'Start free',
        featured: false,
        features: [
          '5 sessions per month',
          '30 audio minutes per month',
          '3 context documents',
          '1 agent (profile)',
        ],
      },
      {
        id: 'pro',
        name: 'Pro',
        price: 'R$ 49',
        tagline: 'For frequent interviews and meetings',
        cta: 'Subscribe to Pro',
        featured: true,
        features: [
          '100 sessions per month',
          '600 audio minutes per month',
          '50 context documents',
          '5 agents',
        ],
      },
      {
        id: 'teams',
        name: 'Teams',
        price: 'R$ 149',
        tagline: 'For teams that interview together',
        cta: 'Subscribe to Teams',
        featured: false,
        features: [
          '1,000 sessions per month',
          '5,000 audio minutes per month',
          '500 context documents',
          '25 agents',
        ],
      },
    ],
  },
  privacy: {
    eyebrow: 'LGPD · Privacy',
    title: 'Your data, under your control.',
    intro: 'InterviewIA is designed for Brazil’s LGPD: nothing is captured or stored without your decision.',
    items: [
      {
        title: 'Explicit consent',
        description: 'Audio capture only starts after your consent, recorded with the policy version.',
      },
      {
        title: 'Audio is not stored',
        description: 'Audio is processed in real time and is not recorded by default.',
      },
      {
        title: 'Export and deletion',
        description: 'Export all your data or delete your account entirely in the console.',
      },
      {
        title: 'Immediate revocation',
        description: 'Revoking consent ends active sessions right away.',
      },
    ],
  },
  faq: {
    eyebrow: 'FAQ',
    title: 'Frequently asked questions.',
    items: [
      {
        q: 'Do I need to install anything?',
        a: 'No. The console runs in the browser. The Chrome extension is optional and only captures a tab’s audio.',
      },
      {
        q: 'Does it work with Google Meet, Zoom or Teams?',
        a: 'There is no direct integration with those platforms. You share the browser tab’s audio or use the microphone — which works in any meeting open in the browser.',
      },
      {
        q: 'Is my meeting audio recorded?',
        a: 'Not by default. Audio is processed in real time to transcribe and translate, and is not stored. You can revoke consent at any time.',
      },
      {
        q: 'What happens without API keys?',
        a: 'The console enters demo mode: transcription, translation and answers are simulated so you can test the flow, at no cost and with no keys.',
      },
      {
        q: 'How do plan limits work?',
        a: 'Each plan has monthly limits for sessions, audio minutes, documents and agents. When you reach a limit, the console tells you and suggests an upgrade — nothing is charged without your subscription.',
      },
      {
        q: 'Can I cancel anytime?',
        a: 'Yes. Cancellation is done in the console and the account goes back to the Free plan, with no penalty.',
      },
    ],
  },
  cta: {
    title: 'Ready to understand everything, in any language?',
    subtitle: 'Open the console, create your profile and run a first session in demo mode — no card required.',
    button: 'Open console',
  },
  footer: {
    note: 'InterviewIA — a multilingual copilot for interviews and meetings.',
    demo: 'In demo mode, with no keys configured, answers are simulated.',
    rights: '© 2026 InterviewIA',
  },
};

const es: Messages = {
  nav: {
    features: 'Funciones',
    how: 'Cómo funciona',
    plans: 'Planes',
    faq: 'Preguntas frecuentes',
    openConsole: 'Abrir consola',
    language: 'Idioma',
  },
  hero: {
    eyebrow: 'InterviewIA · Copiloto multilingüe',
    titleA: 'Tu voz.',
    titleB: 'Sin fronteras.',
    subtitle:
      'Entiende entrevistas y reuniones en otro idioma y recibe sugerencias de respuesta basadas en tu CV — en tiempo real, en el navegador.',
    ctaPrimary: 'Abrir consola',
    ctaSecondary: 'Ver cómo funciona',
    proofTranscription: 'Transcripción en tiempo real',
    proofTranslation: 'Traducción en vivo',
    proofSuggestion: 'Sugerencias con fuentes',
  },
  demo: {
    live: 'Sesión en vivo',
    direction: 'EN → PT-BR',
    badge: 'Demostración simulada',
    play: 'Reproducir demostración',
    pause: 'Pausar',
    replay: 'Ver de nuevo',
    stepQuestion: 'Pregunta · inglés',
    stepTranscript: 'Transcripción',
    stepTranslation: 'Traducción · portugués',
    stepSuggestion: 'Sugerencia · inglés',
    source: 'Fuente: CV — Experiencia',
    note: 'Ejemplo sin audio real. En la consola, la transcripción usa el micrófono o el audio de una pestaña del navegador, siempre con tu consentimiento.',
  },
  features: {
    eyebrow: 'Funciones',
    title: 'Todo lo que necesitas para seguir la conversación.',
    subtitle: 'Funciones reales, que ya funcionan en la consola — nada prometido que aún no exista.',
    items: [
      {
        icon: 'STT',
        title: 'Transcripción en tiempo real',
        description:
          'Audio transcrito al momento con Deepgram Nova-3. Sin clave configurada, el modo demo simula la transcripción.',
      },
      {
        icon: '⇄',
        title: 'Traducción en vivo',
        description: 'Traducción al portugués, inglés o español mientras la conversación ocurre.',
      },
      {
        icon: '✦',
        title: 'Sugerencias con fuentes',
        description:
          'Respuestas cortas basadas en tu CV y documentos, citando la fuente. Tres niveles de cautela: sin cobertura, la IA dice que no sabe.',
      },
      {
        icon: '✓',
        title: 'Consentimiento antes de capturar',
        description: 'Nada se captura sin tu consentimiento explícito. Revocarlo termina las sesiones activas.',
      },
      {
        icon: '◷',
        title: 'Métricas de cada sesión',
        description:
          'Latencia por turno — transcripción, traducción y respuesta — reconexiones y audio perdido, con informe en JSON.',
      },
      {
        icon: '▤',
        title: 'Límites de plan aplicados',
        description:
          'Sesiones, minutos de audio, documentos y agentes medidos por mes. Al llegar al límite, la consola avisa y sugiere la mejora de plan.',
      },
    ],
  },
  how: {
    eyebrow: 'Cómo funciona',
    title: 'Comienza en tres pasos.',
    subtitle: 'Del registro a la primera sesión en vivo en pocos minutos.',
    steps: [
      {
        title: 'Crea tu perfil',
        description:
          'Regístrate en la consola y sube tu CV y documentos. Serán el contexto de las sugerencias.',
      },
      {
        title: 'Comparte el audio',
        description:
          'Elige el idioma de destino y captura con el micrófono o con el audio de una pestaña del navegador — siempre con consentimiento.',
      },
      {
        title: 'Sigue todo en vivo',
        description:
          'Transcripción, traducción y sugerencias aparecen en la consola en tiempo real, con la fuente de cada respuesta.',
      },
    ],
  },
  plans: {
    eyebrow: 'Planes',
    title: 'Empieza gratis. Crece cuando lo necesites.',
    subtitle: 'Precios en reales brasileños, por mes. Cancela cuando quieras — vuelves al plan Free.',
    period: '/mes',
    popular: 'Más popular',
    footnote:
      'La suscripción se gestiona en la consola y el cobro usa Stripe cuando está configurado. Los límites valen por mes y se aplican en la consola.',
    items: [
      {
        id: 'free',
        name: 'Free',
        price: 'R$ 0',
        tagline: 'Para probar el copiloto',
        cta: 'Empezar gratis',
        featured: false,
        features: [
          '5 sesiones por mes',
          '30 minutos de audio por mes',
          '3 documentos de contexto',
          '1 agente (perfil)',
        ],
      },
      {
        id: 'pro',
        name: 'Pro',
        price: 'R$ 49',
        tagline: 'Para entrevistas y reuniones frecuentes',
        cta: 'Suscribirse al Pro',
        featured: true,
        features: [
          '100 sesiones por mes',
          '600 minutos de audio por mes',
          '50 documentos de contexto',
          '5 agentes',
        ],
      },
      {
        id: 'teams',
        name: 'Teams',
        price: 'R$ 149',
        tagline: 'Para equipos que entrevistan juntos',
        cta: 'Suscribirse al Teams',
        featured: false,
        features: [
          '1.000 sesiones por mes',
          '5.000 minutos de audio por mes',
          '500 documentos de contexto',
          '25 agentes',
        ],
      },
    ],
  },
  privacy: {
    eyebrow: 'LGPD · Privacidad',
    title: 'Tus datos, bajo tu control.',
    intro: 'InterviewIA fue diseñada para la LGPD de Brasil: nada se captura ni se guarda sin tu decisión.',
    items: [
      {
        title: 'Consentimiento explícito',
        description:
          'La captura de audio solo comienza después de tu consentimiento, registrado con la versión de la política.',
      },
      {
        title: 'Audio no almacenado',
        description: 'El audio se procesa en tiempo real y no se graba por defecto.',
      },
      {
        title: 'Exportación y eliminación',
        description: 'Exporta todos tus datos o elimina tu cuenta por completo en la consola.',
      },
      {
        title: 'Revocación inmediata',
        description: 'Revocar el consentimiento termina las sesiones activas en el acto.',
      },
    ],
  },
  faq: {
    eyebrow: 'Preguntas frecuentes',
    title: 'Preguntas frecuentes.',
    items: [
      {
        q: '¿Necesito instalar algo?',
        a: 'No. La consola funciona en el navegador. La extensión de Chrome es opcional y solo sirve para capturar el audio de una pestaña.',
      },
      {
        q: '¿Funciona con Google Meet, Zoom o Teams?',
        a: 'No hay integración directa con esas plataformas. Compartes el audio de la pestaña del navegador o usas el micrófono, lo que funciona en cualquier reunión abierta en el navegador.',
      },
      {
        q: '¿Se graba el audio de mis reuniones?',
        a: 'No por defecto. El audio se procesa en tiempo real para transcribir y traducir, y no se almacena. Puedes revocar el consentimiento en cualquier momento.',
      },
      {
        q: '¿Qué pasa sin las claves de API?',
        a: 'La consola entra en modo demo: transcripción, traducción y respuestas se simulan para que pruebes el flujo, sin costo y sin claves.',
      },
      {
        q: '¿Cómo funcionan los límites de los planes?',
        a: 'Cada plan tiene límites mensuales de sesiones, minutos de audio, documentos y agentes. Al llegar a un límite, la consola avisa y sugiere mejorar el plan — nada se cobra sin tu suscripción.',
      },
      {
        q: '¿Puedo cancelar cuando quiera?',
        a: 'Sí. La cancelación se hace en la consola y la cuenta vuelve al plan Free, sin multa.',
      },
    ],
  },
  cta: {
    title: '¿Listo para entenderlo todo, en cualquier idioma?',
    subtitle: 'Abre la consola, crea tu perfil y haz una primera sesión en modo demo — sin tarjeta.',
    button: 'Abrir consola',
  },
  footer: {
    note: 'InterviewIA — copiloto multilingüe para entrevistas y reuniones.',
    demo: 'En modo demo, sin claves configuradas, las respuestas son simuladas.',
    rights: '© 2026 InterviewIA',
  },
};

const zhCN: Messages = {
  nav: {
    features: '功能',
    how: '使用方式',
    plans: '套餐',
    faq: '常见问题',
    openConsole: '打开控制台',
    language: '语言',
  },
  hero: {
    eyebrow: 'InterviewIA · 多语言助手',
    titleA: '你的声音。',
    titleB: '跨越所有边界。',
    subtitle: '实时理解其他语言的面试和会议，并根据你的简历获得回复建议——直接在浏览器中使用。',
    ctaPrimary: '打开控制台',
    ctaSecondary: '查看使用方式',
    proofTranscription: '实时转录',
    proofTranslation: '实时翻译',
    proofSuggestion: '附来源的建议',
  },
  demo: {
    live: '实时会话',
    direction: 'EN → PT-BR',
    badge: '模拟演示',
    play: '播放演示',
    pause: '暂停',
    replay: '再看一次',
    stepQuestion: '问题 · 英语',
    stepTranscript: '转录',
    stepTranslation: '翻译 · 葡萄牙语',
    stepSuggestion: '建议 · 英语',
    source: '来源：简历——工作经历',
    note: '示例，无真实音频。在控制台中，转录使用麦克风或浏览器标签页音频，且始终需要你的同意。',
  },
  features: {
    eyebrow: '功能',
    title: '跟上对话所需的一切。',
    subtitle: '真实功能，已在控制台中可用——不承诺尚未实现的功能。',
    items: [
      {
        icon: 'STT',
        title: '实时转录',
        description: '使用 Deepgram Nova-3 即时转录音频。未配置密钥时，演示模式会模拟转录。',
      },
      {
        icon: '⇄',
        title: '实时翻译',
        description: '对话进行时，实时翻译为葡萄牙语、英语或西班牙语。',
      },
      {
        icon: '✦',
        title: '附来源的建议',
        description: '根据你的简历和文档给出简短回答，并注明来源。三个谨慎等级：没有依据时，AI 会直接说不知道。',
      },
      {
        icon: '✓',
        title: '采集前需同意',
        description: '未经你明确同意，不会采集任何内容。撤销同意会立即结束进行中的会话。',
      },
      {
        icon: '◷',
        title: '每次会话的指标',
        description: '每轮延迟（转录、翻译和回答）、重连次数和丢失音频——并提供 JSON 报告。',
      },
      {
        icon: '▤',
        title: '套餐限额切实执行',
        description: '按月统计会话、音频分钟数、文档和助手数量。达到限额时，控制台会提示并建议升级。',
      },
    ],
  },
  how: {
    eyebrow: '使用方式',
    title: '三步开始。',
    subtitle: '几分钟内从注册到第一次实时会话。',
    steps: [
      {
        title: '创建个人资料',
        description: '在控制台注册并上传简历和文档，它们将成为建议的上下文。',
      },
      {
        title: '分享音频',
        description: '选择目标语言，通过麦克风或浏览器标签页音频进行采集——始终需要同意。',
      },
      {
        title: '实时跟进',
        description: '转录、翻译和建议会实时出现在控制台中，并附每个回答的来源。',
      },
    ],
  },
  plans: {
    eyebrow: '套餐',
    title: '免费开始，需要时再升级。',
    subtitle: '价格为巴西雷亚尔，按月计费。随时可以取消——你将回到免费套餐。',
    period: '/月',
    popular: '最受欢迎',
    footnote: '订阅在控制台中管理，配置后通过 Stripe 扣费。限额按月计算，并在控制台中执行。',
    items: [
      {
        id: 'free',
        name: 'Free',
        price: 'R$ 0',
        tagline: '体验助手',
        cta: '免费开始',
        featured: false,
        features: ['每月 5 次会话', '每月 30 分钟音频', '3 份上下文文档', '1 个助手（个人资料）'],
      },
      {
        id: 'pro',
        name: 'Pro',
        price: 'R$ 49',
        tagline: '适用于频繁的面试和会议',
        cta: '订阅 Pro',
        featured: true,
        features: ['每月 100 次会话', '每月 600 分钟音频', '50 份上下文文档', '5 个助手'],
      },
      {
        id: 'teams',
        name: 'Teams',
        price: 'R$ 149',
        tagline: '适用于一起面试的团队',
        cta: '订阅 Teams',
        featured: false,
        features: ['每月 1,000 次会话', '每月 5,000 分钟音频', '500 份上下文文档', '25 个助手'],
      },
    ],
  },
  privacy: {
    eyebrow: 'LGPD · 隐私',
    title: '你的数据，由你掌控。',
    intro: 'InterviewIA 按照巴西《通用数据保护法》（LGPD）设计：未经你的决定，不会采集或保存任何内容。',
    items: [
      {
        title: '明确同意',
        description: '只有在你同意后才会开始采集音频，并记录所依据的政策版本。',
      },
      {
        title: '音频不予保存',
        description: '音频仅实时处理，默认不会录制。',
      },
      {
        title: '导出与删除',
        description: '可在控制台导出全部数据，或彻底删除账号。',
      },
      {
        title: '立即撤销',
        description: '撤销同意会立即结束进行中的会话。',
      },
    ],
  },
  faq: {
    eyebrow: '常见问题',
    title: '常见问题。',
    items: [
      {
        q: '需要安装什么吗？',
        a: '不需要。控制台在浏览器中运行。Chrome 扩展是可选的，仅用于采集标签页音频。',
      },
      {
        q: '支持 Google Meet、Zoom 或 Teams 吗？',
        a: '没有与这些平台的直接集成。你可以分享浏览器标签页的音频或使用麦克风——在浏览器中打开的任何会议都适用。',
      },
      {
        q: '我的会议音频会被录制吗？',
        a: '默认不会。音频仅实时处理以完成转录和翻译，不会保存。你可以随时撤销同意。',
      },
      {
        q: '没有 API 密钥会怎样？',
        a: '控制台会进入演示模式：转录、翻译和回答均为模拟，供你免费测试流程，无需密钥。',
      },
      {
        q: '套餐限额如何运作？',
        a: '每个套餐对会话、音频分钟数、文档和助手数量设有月度限额。达到限额时，控制台会提示并建议升级——未经订阅不会扣费。',
      },
      {
        q: '可以随时取消吗？',
        a: '可以。在控制台取消后，账号将回到免费套餐，不收取违约金。',
      },
    ],
  },
  cta: {
    title: '准备好用任何语言理解一切了吗？',
    subtitle: '打开控制台，创建个人资料，并以演示模式进行第一次会话——无需信用卡。',
    button: '打开控制台',
  },
  footer: {
    note: 'InterviewIA——面向面试与会议的多语言助手。',
    demo: '在演示模式下，未配置密钥时回答均为模拟。',
    rights: '© 2026 InterviewIA',
  },
};

export const messages: Record<Locale, Messages> = {
  'pt-BR': ptBR,
  en,
  es,
  'zh-CN': zhCN,
};
