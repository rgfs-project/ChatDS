import { useId, useState } from 'react';
import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { cx } from '../../lib/cn';

interface FieldShellProps {
  id: string;
  label: string;
  hint?: ReactNode;
  error?: string | null;
  required?: boolean;
  children: ReactNode;
  className?: string;
}

function FieldShell({ id, label, hint, error, required, children, className }: FieldShellProps) {
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  return (
    <div className={cx('field', className)}>
      <label className="field__label" htmlFor={id}>
        {label}
        {required ? (
          <span className="field__required" aria-hidden="true">
            {' '}
            *
          </span>
        ) : null}
      </label>
      {children}
      {hint ? (
        <p className="field__hint" id={hintId}>
          {hint}
        </p>
      ) : null}
      {error ? (
        <p className="field__error" id={errorId} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export interface TextInputProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  hint?: ReactNode;
  error?: string | null;
  containerClassName?: string;
  trailing?: ReactNode;
}

export function TextInput({
  label,
  hint,
  error,
  id,
  className,
  containerClassName,
  required,
  trailing,
  ...rest
}: TextInputProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const describedBy =
    [hint ? `${inputId}-hint` : null, error ? `${inputId}-error` : null]
      .filter(Boolean)
      .join(' ') || undefined;

  return (
    <FieldShell
      id={inputId}
      label={label}
      hint={hint}
      error={error}
      required={required}
      className={containerClassName}
    >
      <div className={cx('input-wrap', Boolean(trailing) && 'has-trailing')}>
        <input
          {...rest}
          id={inputId}
          required={required}
          className={cx('input', className)}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
        />
        {trailing ? <span className="input-wrap__trailing">{trailing}</span> : null}
      </div>
    </FieldShell>
  );
}

export function PasswordInput(props: Omit<TextInputProps, 'type' | 'trailing'>) {
  const [visible, setVisible] = useState(false);
  return (
    <TextInput
      {...props}
      type={visible ? 'text' : 'password'}
      trailing={
        <button
          type="button"
          className="input__trailing-button"
          onClick={() => setVisible((value) => !value)}
          aria-label={visible ? 'Hide password' : 'Show password'}
          aria-pressed={visible}
          title={visible ? 'Hide password' : 'Show password'}
        >
          {visible ? (
            <EyeOff size={16} strokeWidth={1.8} aria-hidden="true" />
          ) : (
            <Eye size={16} strokeWidth={1.8} aria-hidden="true" />
          )}
        </button>
      }
    />
  );
}

export interface SelectInputProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label: string;
  hint?: ReactNode;
  error?: string | null;
  containerClassName?: string;
}

export function SelectInput({
  label,
  hint,
  error,
  id,
  className,
  containerClassName,
  required,
  children,
  ...rest
}: SelectInputProps) {
  const generatedId = useId();
  const selectId = id ?? generatedId;
  const describedBy =
    [hint ? `${selectId}-hint` : null, error ? `${selectId}-error` : null]
      .filter(Boolean)
      .join(' ') || undefined;

  return (
    <FieldShell
      id={selectId}
      label={label}
      hint={hint}
      error={error}
      required={required}
      className={containerClassName}
    >
      <select
        {...rest}
        id={selectId}
        required={required}
        className={cx('input', 'select', className)}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
      >
        {children}
      </select>
    </FieldShell>
  );
}

export interface CheckboxProps extends InputHTMLAttributes<HTMLInputElement> {
  label: ReactNode;
  hint?: ReactNode;
}

export function Checkbox({ label, hint, id, className, ...rest }: CheckboxProps) {
  const generatedId = useId();
  const checkboxId = id ?? generatedId;
  return (
    <div className={cx('checkbox-field', className)}>
      <input {...rest} type="checkbox" id={checkboxId} className="checkbox" />
      <div>
        <label htmlFor={checkboxId} className="checkbox__label">
          {label}
        </label>
        {hint ? <p className="field__hint">{hint}</p> : null}
      </div>
    </div>
  );
}
