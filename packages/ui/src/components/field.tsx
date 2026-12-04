import React, { forwardRef } from 'react';

export interface FieldProps extends React.HTMLAttributes<HTMLDivElement> {
  label?: React.ReactNode;
  /** Texto de ajuda abaixo do campo. */
  hint?: React.ReactNode;
  /** Mensagem de erro — quando presente, marca o campo como inválido. */
  error?: React.ReactNode;
  /** Id do campo; repassado ao label (htmlFor) e ao controle filho. */
  id?: string;
}

/**
 * Agrupa label + controle + hint/erro. O controle (Input/Textarea/Select)
 * é passado como filho e recebe `id` e `aria-invalid` automaticamente
 * quando for um elemento React com essas props.
 */
export function Field({ label, hint, error, id, className, children, ...props }: FieldProps) {
  const child = React.isValidElement(children)
    ? React.cloneElement(children as React.ReactElement<{ id?: string; 'aria-invalid'?: boolean }>, {
        id: (children as React.ReactElement<{ id?: string }>).props.id ?? id,
        'aria-invalid': error ? true : undefined,
      })
    : children;
  return (
    <div className={['ia-field', className].filter(Boolean).join(' ')} {...props}>
      {label ? (
        <label className="ia-label" htmlFor={id}>
          {label}
        </label>
      ) : null}
      {child}
      {error ? (
        <span className="ia-error" role="alert">
          {error}
        </span>
      ) : hint ? (
        <span className="ia-hint">{hint}</span>
      ) : null}
    </div>
  );
}

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  invalid?: boolean;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { invalid = false, className, ...props },
  ref,
) {
  return (
    <input
      ref={ref}
      aria-invalid={invalid || undefined}
      className={['ia-input', invalid && 'ia-input--error', className].filter(Boolean).join(' ')}
      {...props}
    />
  );
});

export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  invalid?: boolean;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { invalid = false, className, ...props },
  ref,
) {
  return (
    <textarea
      ref={ref}
      aria-invalid={invalid || undefined}
      className={['ia-textarea', invalid && 'ia-textarea--error', className].filter(Boolean).join(' ')}
      {...props}
    />
  );
});

export interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  invalid?: boolean;
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { invalid = false, className, ...props },
  ref,
) {
  return (
    <select
      ref={ref}
      aria-invalid={invalid || undefined}
      className={['ia-select', invalid && 'ia-select--error', className].filter(Boolean).join(' ')}
      {...props}
    />
  );
});

/** Rótulo avulso (quando o campo não usa `Field`). */
export function Label({ className, ...props }: React.LabelHTMLAttributes<HTMLLabelElement>) {
  return <label className={['ia-label', className].filter(Boolean).join(' ')} {...props} />;
}
