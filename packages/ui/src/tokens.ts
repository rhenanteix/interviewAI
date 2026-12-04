/**
 * InterviewIA — design tokens (fonte única de verdade).
 *
 * Os valores aqui espelham as variáveis CSS de `tokens.css`: mude um token
 * nos dois lugares. O CSS é o que os apps usam em runtime; este módulo é
 * para código que precisa dos valores em JS/TS (ex.: canvas, gráficos,
 * testes de contraste) e para garantir, via teste, que nenhum token some.
 *
 * Paleta: continuidade com a identidade já usada no produto (verde-menta
 * #50dfb9 / #58e4bd e azul-marinho #101c32), reorganizada num sistema
 * claro-primeiro com variante escura. O acento de ação em fundo claro é
 * um verde-azulado escuro (#0b8a6e) para manter contraste AA com texto
 * branco; o menta vivo (#4ee0b4) fica para superfícies escuras.
 */

export const colors = {
  /** Acento principal — ações primárias, links, foco (fundo claro). */
  brand: {
    50: '#ecfdf5',
    100: '#d1fae5',
    200: '#a7f3d0',
    300: '#6ee7b7',
    /** Menta vivo da marca — uso em fundo escuro e detalhes. */
    400: '#4ee0b4',
    500: '#10b981',
    /** Ação primária em fundo claro (contraste AA com branco). */
    600: '#0b8a6e',
    700: '#0a6e59',
    800: '#0a5747',
    900: '#0a453b',
  },
  /** Azul-marinho da marca — sidebar, hero escuro, texto de títulos. */
  ink: {
    50: '#f6f8fb',
    100: '#eef2f7',
    200: '#e2e8f0',
    300: '#cbd5e1',
    400: '#94a3b8',
    500: '#64748b',
    600: '#475569',
    700: '#334155',
    800: '#1e293b',
    /** Fundo escuro principal (console/landing escura). */
    900: '#101c32',
    950: '#0b111e',
  },
  semantic: {
    success: '#15803d',
    successBg: '#dcfce7',
    warning: '#b45309',
    warningBg: '#fef3c7',
    danger: '#b91c1c',
    dangerBg: '#fee2e2',
    info: '#1d4ed8',
    infoBg: '#dbeafe',
  },
} as const;

export const font = {
  family: {
    sans: "Inter, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif",
    mono: "ui-monospace, 'SF Mono', SFMono-Regular, Menlo, Consolas, monospace",
  },
  size: {
    xs: '0.75rem',
    sm: '0.875rem',
    md: '1rem',
    lg: '1.125rem',
    xl: '1.25rem',
    '2xl': '1.5rem',
    '3xl': '1.875rem',
    '4xl': '2.25rem',
    '5xl': '3rem',
  },
  weight: {
    regular: 400,
    medium: 500,
    semibold: 600,
    bold: 700,
    extrabold: 800,
  },
  /** Altura de linha por uso. */
  lineHeight: {
    tight: 1.1,
    snug: 1.25,
    normal: 1.5,
    relaxed: 1.75,
  },
  /** Tracking de títulos grandes (mais fechado) e de eyebrows. */
  letterSpacing: {
    tight: '-0.02em',
    normal: '0em',
    wide: '0.08em',
    eyebrow: '0.14em',
  },
} as const;

/** Escala de espaçamento — base 4px. */
export const space = {
  0: '0',
  1: '0.25rem',
  2: '0.5rem',
  3: '0.75rem',
  4: '1rem',
  5: '1.25rem',
  6: '1.5rem',
  8: '2rem',
  10: '2.5rem',
  12: '3rem',
  16: '4rem',
  20: '5rem',
  24: '6rem',
} as const;

export const radius = {
  none: '0',
  sm: '0.5rem',
  md: '0.625rem',
  lg: '1rem',
  xl: '1.375rem',
  full: '9999px',
} as const;

export const shadow = {
  none: 'none',
  sm: '0 1px 2px rgb(16 24 40 / 0.06), 0 1px 3px rgb(16 24 40 / 0.1)',
  md: '0 6px 24px rgb(23 37 61 / 0.08)',
  lg: '0 16px 45px rgb(0 0 0 / 0.12)',
  xl: '0 25px 90px rgb(0 0 0 / 0.3)',
} as const;

/** Breakpoints (min-width) usados nas media queries dos apps. */
export const breakpoint = {
  sm: '40rem',
  md: '53.125rem',
  lg: '62.5rem',
  xl: '80rem',
} as const;

/**
 * Nomes das variáveis CSS geradas em `tokens.css`.
 * Ex.: `cssVar('color-bg')` → `var(--ia-color-bg)`.
 */
export type TokenVar =
  | 'color-bg'
  | 'color-surface'
  | 'color-surface-muted'
  | 'color-border'
  | 'color-text'
  | 'color-text-muted'
  | 'color-text-inverse'
  | 'color-accent'
  | 'color-accent-strong'
  | 'color-accent-contrast'
  | 'color-accent-soft'
  | 'color-success'
  | 'color-warning'
  | 'color-danger'
  | 'color-info';

export function cssVar(name: TokenVar): string {
  return `var(--ia-${name})`;
}

export const tokens = { colors, font, space, radius, shadow, breakpoint } as const;
export type Tokens = typeof tokens;
