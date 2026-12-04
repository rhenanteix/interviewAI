import { describe, expect, it } from 'vitest';
import { breakpoint, colors, cssVar, font, radius, shadow, space, tokens } from './tokens.js';

const HEX = /^#[0-9a-f]{6}$/;

function collectStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value);
  else if (value && typeof value === 'object')
    for (const v of Object.values(value)) collectStrings(v, out);
  return out;
}

describe('tokens', () => {
  it('todas as cores são hex válidas (#rrggbb)', () => {
    for (const value of collectStrings(colors)) expect(value, value).toMatch(HEX);
  });

  it('o acento de ação em fundo claro é o verde-azulado da marca', () => {
    expect(colors.brand[600]).toBe('#0b8a6e');
    // Menta vivo preservado para superfícies escuras.
    expect(colors.brand[400]).toBe('#4ee0b4');
  });

  it('a escala de espaçamento é crescente (base 4px)', () => {
    const values = Object.values(space).map((v) => Number.parseFloat(v.replace('rem', '')));
    const sorted = [...values].sort((a, b) => a - b);
    expect(values).toEqual(sorted);
    expect(space[1]).toBe('0.25rem');
    expect(space[4]).toBe('1rem');
  });

  it('raios e sombras cobrem os tamanhos usados pelos componentes', () => {
    expect(radius.sm).toBeDefined();
    expect(radius.md).toBeDefined();
    expect(radius.lg).toBeDefined();
    expect(radius.xl).toBeDefined();
    expect(radius.full).toBe('9999px');
    expect(shadow.sm).toBeDefined();
    expect(shadow.md).toBeDefined();
    expect(shadow.lg).toBeDefined();
  });

  it('tipografia usa Inter com fallback de sistema', () => {
    expect(font.family.sans.startsWith('Inter')).toBe(true);
    expect(font.size.md).toBe('1rem');
    expect(font.weight.bold).toBe(700);
  });

  it('breakpoints são crescentes', () => {
    const values = Object.values(breakpoint).map((v) => Number.parseFloat(v.replace('rem', '')));
    expect(values).toEqual([...values].sort((a, b) => a - b));
  });

  it('cssVar gera variáveis com o prefixo --ia-', () => {
    expect(cssVar('color-bg')).toBe('var(--ia-color-bg)');
    expect(cssVar('color-accent')).toBe('var(--ia-color-accent)');
  });

  it('o agregado `tokens` expõe todos os grupos', () => {
    expect(Object.keys(tokens).sort()).toEqual(
      ['breakpoint', 'colors', 'font', 'radius', 'shadow', 'space'].sort(),
    );
  });
});
