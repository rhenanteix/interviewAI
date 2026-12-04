import React, { forwardRef } from 'react';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Ocupa toda a largura do container. */
  block?: boolean;
}

function classNames(...parts: Array<string | false | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

/**
 * Botão base do InterviewIA. Estilos em `components.css` (classe `ia-btn`).
 * Não define cor fora dos tokens — a variante decide tudo.
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', block = false, className, type = 'button', ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={classNames(
        'ia-btn',
        `ia-btn--${variant}`,
        size !== 'md' && `ia-btn--${size}`,
        block && 'ia-btn--block',
        className,
      )}
      {...props}
    />
  );
});
