import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { LandingPage } from './App';
import { DEMO_SCRIPT, messages, type Locale, type Messages } from './i18n';

const noop = () => {};

function render(locale: Locale): string {
  return renderToString(<LandingPage locale={locale} onLocaleChange={noop} />);
}

/** Caminhos de todas as chaves (objetos e arrays) para comparar idiomas. */
function keyPaths(value: unknown, prefix = ''): string[] {
  if (Array.isArray(value)) {
    const out = [`${prefix}[len=${value.length}]`];
    value.forEach((item, i) => out.push(...keyPaths(item, `${prefix}[${i}]`)));
    return out;
  }
  if (value !== null && typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) =>
      keyPaths(v, prefix ? `${prefix}.${k}` : k),
    );
  }
  return [prefix];
}

describe('landing (pt-BR)', () => {
  const html = render('pt-BR');

  it('hero explica o produto e aponta o CTA para o console real', () => {
    expect(html).toContain('Sua voz.');
    expect(html).toContain('Todas as fronteiras.');
    expect(html).toContain('href="/app/"');
  });

  it('demonstração é marcada como simulada e mostra o fluxo EN → PT-BR', () => {
    expect(html).toContain('Demonstração simulada');
    expect(html).toContain(DEMO_SCRIPT.question);
    expect(html).toContain(DEMO_SCRIPT.translation);
    expect(html).toContain(DEMO_SCRIPT.suggestion);
    expect(html).toContain('Fonte: CV');
  });

  it('planos com os preços e limites reais do backend', () => {
    expect(html).toContain('R$ 0');
    expect(html).toContain('R$ 49');
    expect(html).toContain('R$ 149');
    expect(html).toContain('5 sessões por mês');
    expect(html).toContain('100 sessões por mês');
    expect(html).toContain('1.000 sessões por mês');
    expect(html).toContain('Mais popular');
  });

  it('não promete integrações que não existem', () => {
    expect(html).not.toContain('Discord');
    expect(html).not.toContain('OBS');
    expect(html).not.toContain('Slack');
    expect(html).not.toContain('microfone virtual');
    expect(html).not.toContain('Zoom · Teams');
  });

  it('FAQ diz que não há integração direta com Meet/Zoom/Teams', () => {
    expect(html).toContain('Não há integração direta');
  });

  it('cobre LGPD/consentimento', () => {
    expect(html).toContain('Consentimento explícito');
    expect(html).toContain('Áudio não armazenado');
    expect(html).toContain('Revogação imediata');
  });
});

describe('i18n', () => {
  it('todos os idiomas têm exatamente as mesmas chaves do pt-BR', () => {
    const base = keyPaths(messages['pt-BR']).sort();
    (Object.keys(messages) as Locale[]).forEach((locale) => {
      expect(keyPaths(messages[locale]).sort()).toEqual(base);
    });
  });

  it('renderiza em todos os idiomas sem erro', () => {
    const titles: Record<Locale, string> = {
      'pt-BR': 'Sua voz.',
      en: 'Your voice.',
      es: 'Tu voz.',
      'zh-CN': '你的声音。',
    };
    (Object.keys(messages) as Locale[]).forEach((locale) => {
      expect(render(locale)).toContain(titles[locale]);
    });
  });

  it('o tipo Messages cobre todas as seções esperadas', () => {
    const t: Messages = messages['pt-BR'];
    expect(Object.keys(t).sort()).toEqual(
      ['cta', 'demo', 'faq', 'features', 'footer', 'hero', 'how', 'nav', 'plans', 'privacy'].sort(),
    );
  });
});
