'use client';

import { useId, type CSSProperties, type ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface FormFieldControlProps {
  id: string;
  'aria-describedby'?: string;
  'aria-invalid'?: true;
  'aria-required'?: true;
  required?: boolean;
}

export interface FormFieldProps {
  label: ReactNode;
  children: (controlProps: FormFieldControlProps) => ReactNode;
  id?: string;
  hint?: ReactNode;
  error?: ReactNode;
  invalid?: boolean;
  describedBy?: string;
  required?: boolean;
  layout?: 'default' | 'compact' | 'inline';
  className?: string;
  labelClassName?: string;
  labelStyle?: CSSProperties;
}

export function FormField({
  label,
  children,
  id,
  hint,
  error,
  invalid,
  describedBy,
  required = false,
  layout = 'default',
  className,
  labelClassName,
  labelStyle,
}: FormFieldProps) {
  const generatedId = useId();
  const controlId = id ?? generatedId;
  const hintId = `${generatedId}-hint`;
  const errorId = `${generatedId}-error`;

  const isInvalid = Boolean(error) || Boolean(invalid);
  const describedByIds = [
    hint ? hintId : null,
    error ? errorId : null,
    describedBy ?? null,
  ].filter(Boolean);

  const controlProps: FormFieldControlProps = {
    id: controlId,
    ...(describedByIds.length > 0
      ? { 'aria-describedby': describedByIds.join(' ') }
      : {}),
    ...(isInvalid ? { 'aria-invalid': true } : {}),
    ...(required ? { required: true, 'aria-required': true } : {}),
  };

  return (
    <div
      className={cn(
        layout === 'inline'
          ? 'flex min-w-0 flex-col gap-1'
          : layout === 'compact'
            ? 'space-y-1'
            : 'space-y-1.5',
        className
      )}
    >
      <label
        htmlFor={controlId}
        className={cn(
          'block text-xs font-medium text-[var(--text-secondary)]',
          labelClassName
        )}
        style={labelStyle}
      >
        {label}
      </label>

      {children(controlProps)}

      {hint && (
        <p
          id={hintId}
          className={cn(
            'text-xs text-[var(--text-secondary)]',
            layout === 'compact' && 'text-[11px]'
          )}
        >
          {hint}
        </p>
      )}

      {error && (
        <p
          id={errorId}
          role="alert"
          className={cn(
            'text-xs text-red-600 dark:text-red-400',
            layout === 'compact' && 'text-[11px]'
          )}
        >
          {error}
        </p>
      )}
    </div>
  );
}
