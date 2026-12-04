import React from 'react';

/** Kicker de seção em caixa alta (ex.: "01 / Transcrição"). */
export function Eyebrow({ className, ...props }: React.HTMLAttributes<HTMLSpanElement>) {
  return <span className={['ia-eyebrow', className].filter(Boolean).join(' ')} {...props} />;
}
