import React from 'react';

export type BadgeTone = 'neutral' | 'brand' | 'success' | 'warning' | 'danger' | 'info';

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
}

/**
 * Selo curto em caixa alta (ex.: estado da sessão, plano, "demo").
 * `tone="warning"` cobre o selo de modo demo atual ("IA demonstrativa").
 */
export function Badge({ tone = 'neutral', className, ...props }: BadgeProps) {
  return (
    <span
      className={['ia-badge', tone !== 'neutral' && `ia-badge--${tone}`, className]
        .filter(Boolean)
        .join(' ')}
      {...props}
    />
  );
}
