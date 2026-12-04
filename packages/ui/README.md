# @interviewia/ui — design system do InterviewIA

Fundação visual compartilhada por `apps/landing` e `apps/web`. Segue a
mesma convenção de `packages/shared`: pacote source-only (sem build),
`main`/`types` apontando para `src/index.ts`, com `typecheck` e `test`
(vitest) próprios.

## Uso

```tsx
import { Badge, Button, Card, CardHeader, CardTitle, Field, Input } from '@interviewia/ui';
import '@interviewia/ui/components.css'; // tokens + estilos, uma vez no entrypoint
```

Tema claro por padrão. Tema escuro: `<html data-theme="dark">`.

## O que tem aqui

| Módulo | Conteúdo |
| --- | --- |
| `tokens.ts` | Cores, tipografia, espaçamento (base 4px), raios, sombras, breakpoints — espelhados em `tokens.css` |
| `tokens.css` | Variáveis CSS `--ia-*` (claro em `:root`, escuro em `[data-theme="dark"]`) |
| `components.css` | Classes `ia-btn`, `ia-card`, `ia-badge`, `ia-field`, `ia-input`, `ia-eyebrow`… |
| `components/button.tsx` | `Button` — variantes `primary`/`secondary`/`ghost`/`danger`, tamanhos `sm`/`md`/`lg`, `block` |
| `components/card.tsx` | `Card`, `CardHeader`, `CardTitle`, `CardDescription`, `CardFooter` |
| `components/badge.tsx` | `Badge` — tons `neutral`/`brand`/`success`/`warning`/`danger`/`info` |
| `components/field.tsx` | `Field` (label + hint/erro), `Input`, `Textarea`, `Select`, `Label` |
| `components/eyebrow.tsx` | `Eyebrow` — kicker de seção em caixa alta |

## Identidade

Nome **InterviewIA** mantido. Paleta com continuidade na identidade já
usada no produto: menta vivo `#4ee0b4` e azul-marinho `#101c32`, reorganizados
num sistema claro-primeiro. Em fundo claro, a ação primária usa o
verde-azulado escuro `#0b8a6e` (contraste AA com branco); o menta vivo fica
para superfícies escuras. Tipografia: Inter com fallback de sistema.

## Regras

- Nada aqui importa nada de `apps/*` nem de `packages/providers` — o
  pacote só depende de `react`/`react-dom` (peer) e não conhece backend,
  chaves ou modo demo.
- Novo componente? Crie em `src/components/`, exporte em `src/index.ts`,
  estilize em `components.css` usando só variáveis `--ia-*`, e cubra com
  teste em `src/components.test.tsx` (renderização via
  `react-dom/server`).
- Mudou um token? Mude em `tokens.ts` **e** em `tokens.css` — os testes
  de `tokens.test.ts` verificam os valores de `tokens.ts`.
