import { useId } from 'react';
import type { ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { cx } from '../../lib/cn';
import { Spinner } from '../ui/Button';
import { Switch } from '../ui/Switch';

/**
 * macOS System Settings building blocks: a rounded inset panel of 44px rows with
 * hairlines inset from the left. Every row is one line - a label on the left and
 * its value, control, or chevron on the right. Nothing sits under a label except
 * a validation error, so a row never reads as a heading with a sub-heading.
 */
export function SettingsGroup({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cx('settings-group', className)}>
      <div className="settings-group__panel">{children}</div>
    </div>
  );
}

function RowMain({
  label,
  error,
  htmlFor,
}: {
  label: string;
  error?: string | null;
  htmlFor?: string;
}) {
  return (
    <div className="settings-row__main">
      {htmlFor ? (
        <label className="settings-row__label" htmlFor={htmlFor}>
          {label}
        </label>
      ) : (
        <span className="settings-row__label">{label}</span>
      )}
      {error ? <span className="settings-row__error">{error}</span> : null}
    </div>
  );
}

export function SettingsValueRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="settings-row">
      <RowMain label={label} />
      <span className="settings-row__value">{value}</span>
    </div>
  );
}

export function SettingsNavRow({
  label,
  value,
  onClick,
}: {
  label: string;
  value?: ReactNode;
  onClick: () => void;
}) {
  return (
    <button type="button" className="settings-row settings-row--button" onClick={onClick}>
      <RowMain label={label} />
      {value ? <span className="settings-row__value">{value}</span> : null}
      <ChevronRight
        className="settings-row__chevron"
        size={16}
        strokeWidth={1.9}
        aria-hidden="true"
      />
    </button>
  );
}

export function SettingsToggleRow({
  label,
  controlLabel,
  value,
  checked,
  onChange,
  disabled = false,
}: {
  label: string;
  controlLabel?: string;
  value?: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className="settings-row">
      <RowMain label={label} />
      {value ? <span className="settings-row__value">{value}</span> : null}
      <Switch
        label={controlLabel ?? label}
        checked={checked}
        onChange={onChange}
        disabled={disabled}
      />
    </div>
  );
}

export function SettingsSelectRow({
  label,
  value,
  onChange,
  disabled = false,
  children,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div className="settings-row">
      <RowMain label={label} htmlFor={id} />
      <select
        id={id}
        className="input select settings-row__control settings-row__select"
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      >
        {children}
      </select>
    </div>
  );
}

export function SettingsInputRow({
  label,
  value,
  onChange,
  hint,
  type = 'text',
  min,
  max,
  step,
  error,
  placeholder,
  disabled = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: ReactNode;
  type?: 'text' | 'number' | 'password';
  min?: number;
  max?: number;
  step?: number;
  error?: string | null;
  placeholder?: string;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="settings-row">
      <RowMain label={label} error={error} htmlFor={id} />
      <input
        id={id}
        type={type}
        className="input settings-row__control settings-row__input"
        value={value}
        min={min}
        max={max}
        step={step}
        placeholder={placeholder}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
      {hint ? <span className="settings-row__value">{hint}</span> : null}
      {error ? (
        <span className="sr-only" id={`${id}-error`}>
          {error}
        </span>
      ) : null}
    </div>
  );
}

export function SettingsActionRow({
  label,
  icon,
  value,
  onClick,
  danger = false,
  loading = false,
  disabled = false,
}: {
  label: string;
  icon?: ReactNode;
  value?: ReactNode;
  onClick: () => void;
  danger?: boolean;
  loading?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className={cx('settings-row', 'settings-row--button', danger && 'settings-row--danger')}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      onClick={onClick}
    >
      {loading ? <Spinner className="settings-row__spinner" /> : icon}
      <span className="settings-row__label">{label}</span>
      {value ? <span className="settings-row__value">{value}</span> : null}
    </button>
  );
}

export function SettingsActions({ children }: { children: ReactNode }) {
  return <div className="settings-actions">{children}</div>;
}

export function SettingsPanelNote({ children, tone }: { children: ReactNode; tone?: 'error' }) {
  return (
    <p className={cx('settings-panel__note', tone === 'error' && 'settings-panel__note--error')}>
      {children}
    </p>
  );
}

export function SettingsStatus({ status }: { status: 'ok' | 'stale' | 'unavailable' }) {
  return (
    <span className={cx('settings-status', `settings-status--${status}`)}>
      <span className="settings-status__dot" aria-hidden="true" />
      {status === 'ok' ? 'Available' : status === 'stale' ? 'Stale' : 'Unavailable'}
    </span>
  );
}
