import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cx } from '../../lib/cn';

export type ButtonVariant = 'ghost' | 'primary' | 'danger' | 'subtle';
export type ButtonSize = 'sm' | 'md';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  leadingIcon?: ReactNode;
  iconOnly?: boolean;
}

export function Spinner({ className }: { className?: string }) {
  return <span className={cx('spinner', className)} aria-hidden="true" />;
}

export function Button({
  variant = 'ghost',
  size = 'md',
  loading = false,
  leadingIcon,
  iconOnly = false,
  className,
  children,
  disabled,
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      className={cx(
        'btn',
        `btn--${variant}`,
        `btn--${size}`,
        iconOnly && 'btn--icon',
        loading && 'btn--loading',
        className,
      )}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
    >
      {loading ? <Spinner className="btn__spinner" /> : leadingIcon}
      {iconOnly ? null : <span className="btn__label">{children}</span>}
      {iconOnly && !loading ? children : null}
    </button>
  );
}

export interface IconButtonProps extends Omit<ButtonProps, 'iconOnly' | 'children'> {
  label: string;
  children: ReactNode;
  tooltip?: boolean;
}

export function IconButton({ label, tooltip = true, ...rest }: IconButtonProps) {
  return (
    <Button {...rest} iconOnly aria-label={label} title={tooltip ? label : undefined}>
      {rest.children}
    </Button>
  );
}
