import React from 'react';

export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Remove a sombra, mantendo borda e fundo (ex.: dentro de outro card). */
  flat?: boolean;
}

/** Superfície base do InterviewIA (classe `ia-card`). */
export function Card({ flat = false, className, ...props }: CardProps) {
  return (
    <div className={['ia-card', flat && 'ia-card--flat', className].filter(Boolean).join(' ')} {...props} />
  );
}

export function CardHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={['ia-card__header', className].filter(Boolean).join(' ')} {...props} />;
}

export function CardTitle({ className, ...props }: React.HTMLAttributes<HTMLHeadingElement>) {
  return <h2 className={['ia-card__title', className].filter(Boolean).join(' ')} {...props} />;
}

export function CardDescription({ className, ...props }: React.HTMLAttributes<HTMLParagraphElement>) {
  return <p className={['ia-card__description', className].filter(Boolean).join(' ')} {...props} />;
}

export function CardFooter({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={['ia-card__footer', className].filter(Boolean).join(' ')} {...props} />;
}
