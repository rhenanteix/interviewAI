import { describe, expect, it } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Badge } from './components/badge.js';
import { Button } from './components/button.js';
import { Card, CardDescription, CardFooter, CardHeader, CardTitle } from './components/card.js';
import { Eyebrow } from './components/eyebrow.js';
import { Field, Input, Select, Textarea } from './components/field.js';

describe('Button', () => {
  it('renderiza a variante primária por padrão', () => {
    const html = renderToStaticMarkup(<Button>Entrar</Button>);
    expect(html).toContain('ia-btn ia-btn--primary');
    expect(html).toContain('type="button"');
    expect(html).toContain('Entrar');
  });

  it('aplica variante, tamanho e block', () => {
    const html = renderToStaticMarkup(
      <Button variant="secondary" size="lg" block>
        Voltar
      </Button>,
    );
    expect(html).toContain('ia-btn--secondary');
    expect(html).toContain('ia-btn--lg');
    expect(html).toContain('ia-btn--block');
  });

  it('repasse disabled e className extra', () => {
    const html = renderToStaticMarkup(
      <Button disabled className="extra">
        Aguarde…
      </Button>,
    );
    expect(html).toContain('disabled');
    expect(html).toContain('extra');
  });
});

describe('Card', () => {
  it('renderiza título, descrição e rodapé', () => {
    const html = renderToStaticMarkup(
      <Card>
        <CardHeader>
          <CardTitle>Sessão ao vivo</CardTitle>
          <CardDescription>Tradução em tempo real.</CardDescription>
        </CardHeader>
        <p>Conteúdo</p>
        <CardFooter>
          <span>rodapé</span>
        </CardFooter>
      </Card>,
    );
    expect(html).toContain('ia-card');
    expect(html).toContain('ia-card__title');
    expect(html).toContain('Sessão ao vivo');
    expect(html).toContain('ia-card__description');
    expect(html).toContain('ia-card__footer');
  });

  it('flat remove a sombra', () => {
    const html = renderToStaticMarkup(<Card flat>oi</Card>);
    expect(html).toContain('ia-card--flat');
  });
});

describe('Badge', () => {
  it('renderiza o tom de aviso usado pelo selo de modo demo', () => {
    const html = renderToStaticMarkup(<Badge tone="warning">IA demonstrativa</Badge>);
    expect(html).toContain('ia-badge ia-badge--warning');
    expect(html).toContain('IA demonstrativa');
  });

  it('o tom neutro não adiciona modificador', () => {
    const html = renderToStaticMarkup(<Badge>Rascunho</Badge>);
    expect(html).toBe('<span class="ia-badge">Rascunho</span>');
  });
});

describe('Field / Input / Textarea / Select', () => {
  it('liga label ao input pelo id e mostra hint', () => {
    const html = renderToStaticMarkup(
      <Field id="nome" label="Seu nome" hint="Como podemos chamar você?">
        <Input placeholder="Ana" />
      </Field>,
    );
    expect(html).toContain('<label class="ia-label" for="nome">Seu nome</label>');
    expect(html).toContain('id="nome"');
    expect(html).toContain('ia-hint');
    expect(html).toContain('placeholder="Ana"');
  });

  it('erro substitui o hint, marca aria-invalid e usa role=alert', () => {
    const html = renderToStaticMarkup(
      <Field id="email" label="E-mail" hint="nunca aparece" error="E-mail inválido">
        <Input type="email" />
      </Field>,
    );
    expect(html).not.toContain('nunca aparece');
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('role="alert"');
    expect(html).toContain('E-mail inválido');
  });

  it('Textarea e Select usam as classes do sistema', () => {
    expect(renderToStaticMarkup(<Textarea />)).toContain('class="ia-textarea"');
    expect(
      renderToStaticMarkup(
        <Select>
          <option value="pt-BR">Português</option>
        </Select>,
      ),
    ).toContain('class="ia-select"');
  });
});

describe('Eyebrow', () => {
  it('renderiza o kicker de seção', () => {
    const html = renderToStaticMarkup(<Eyebrow>01 / Transcrição</Eyebrow>);
    expect(html).toBe('<span class="ia-eyebrow">01 / Transcrição</span>');
  });
});
