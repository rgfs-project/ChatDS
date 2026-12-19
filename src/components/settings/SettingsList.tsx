import { useId } from 'react';
import type { ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { cx } from '../../lib/cn';
import { Spinner } from '../ui/Button';
import { Switch } from '../ui/Switch';

/**
 * macOS System Settings building blocks: a rounded inset panel of 44px rows,
 * hairlines inset from the left, and an optional caption under the panel.
 */
export function SettingsGroup({ footer, children }: { footer?: ReactNode; children: ReactNode }) {
  return (
    <div className="settings-group">
      <div className="settings-group__panel">{children}</div>
      {footer ? <p className="settings-group__footer">{footer}</p> : null}
    </div>
  );
}

function RowMain({
  label,
  detail,
  htmlFor,
}: {
  label: string;
  detail?: ReactNode;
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
      {detail ? <span className="settings-row__detail">{detail}</span> : null}
    </div>
  );
}

export function SettingsValueRow({
  label,
  value,
  detail,
}: {
  label: string;
  value: ReactNode;
  detail?: ReactNode;
}) {
  return (
    <div className="settings-row">
      <RowMain label={label} detail={detail} />
      <span className="settings-row__value">{value}</span>
    </div>
  );
}

export function SettingsNavRow({
  label,
  detail,
  value,
  onClick,
}: {
  label: string;
  detail?: ReactNode;
  value?: ReactNode;
  onClick: () => void;
}) {
  return (
    <button type="button" className="settings-row settings-row--button" onClick={onClick}>
      <RowMain label={label} detail={detail} />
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
  detail,
  checked,
  onChange,
  disabled = false,
}: {
  label: string;
  controlLabel?: string;
  detail?: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className="settings-row">
      <RowMain label={label} detail={detail} />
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
  detail,
  value,
  onChange,
  disabled = false,
  children,
}: {
  label: string;
  detail?: ReactNode;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div className="settings-row">
      <RowMain label={label} detail={detail} htmlFor={id} />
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
  detail,
  value,
  onChange,
  type = 'text',
  min,
  max,
  step,
  error,
  placeholder,
  disabled = false,
}: {
  label: string;
  detail?: ReactNode;
  value: string;
  onChange: (value: string) => void;
  type?: 'text' | 'number' | 'password';
  min?: number;
  max?: number;
  step?: number;
  error?: string | null;
  placeholder?: string;
  disabled?: boolean;
}) {
  const id = useId();
  const errorId = `${id}-error`;
  return (
    <div className={cx('settings-row', 'settings-row--stacked')}>
      <RowMain
        label={label}
        detail={error ? <span className="settings-row__error">{error}</span> : detail}
        htmlFor={id}
      />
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
        aria-describedby={error ? errorId : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
      {error ? (
        <span className="sr-only" id={errorId}>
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
