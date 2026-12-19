const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const dateFormatter = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
});

const dateYearFormatter = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});

const dateTimeFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

const timeFormatter = new Intl.DateTimeFormat(undefined, {
  timeStyle: 'short',
});

const numberFormatter = new Intl.NumberFormat();

function parseDate(value: string): Date | null {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function compact(value: number, unit: 'm' | 'h' | 'd'): string {
  return `${value}${unit}`;
}

/** A quiet, compact relative timestamp for the sidebar and audit log. */
export function formatRelativeTime(value: string, now = Date.now()): string {
  const date = parseDate(value);
  if (!date) return '';

  const diff = date.getTime() - now;
  const abs = Math.abs(diff);
  const future = diff > 0;
  const suffix = future ? '' : ' ago';
  const prefix = future ? 'in ' : '';

  if (abs < 45_000) return 'just now';
  if (abs < HOUR) {
    const minutes = Math.max(1, Math.round(abs / MINUTE));
    return `${prefix}${compact(minutes, 'm')}${suffix}`;
  }
  if (abs < DAY) {
    const hours = Math.max(1, Math.round(abs / HOUR));
    return `${prefix}${compact(hours, 'h')}${suffix}`;
  }
  if (abs < 7 * DAY) {
    const days = Math.max(1, Math.round(abs / DAY));
    return `${prefix}${compact(days, 'd')}${suffix}`;
  }

  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return sameYear ? dateFormatter.format(date) : dateYearFormatter.format(date);
}

export function formatDateTime(value: string): string {
  const date = parseDate(value);
  return date ? dateTimeFormatter.format(date) : '';
}

export function formatTime(value: string): string {
  const date = parseDate(value);
  return date ? timeFormatter.format(date) : '';
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  const precision = value >= 100 ? 0 : value >= 10 ? 1 : 1;
  return `${value.toFixed(precision)} ${units[index] ?? 'KB'}`;
}

export function formatNumber(value: number): string {
  return numberFormatter.format(value);
}

export function initials(name: string): string {
  const cleaned = name.trim();
  if (!cleaned) return '?';
  const parts = cleaned.split(/[\s._-]+/).filter(Boolean);
  const first = parts[0];
  const last = parts.length > 1 ? parts[parts.length - 1] : undefined;
  if (!first) return '?';
  return `${first.charAt(0)}${last ? last.charAt(0) : ''}`.toUpperCase();
}

export function truncate(value: string, max: number): string {
  if (value.length <= max) return value;
  return `${value.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}
