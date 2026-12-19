import type { LogLevel } from './config.js';

const LEVELS: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

const REDACTED = '[redacted]';
const SECRET_KEY_RE = /(pass(word|hash)?|secret|token|cookie|authorization|api[_-]?key|csrf)/i;
const SENSITIVE_HEADERS = new Set(['authorization', 'cookie', 'set-cookie', 'x-csrf-token']);

export interface Logger {
  level: LogLevel;
  debug(message: string, fields?: Record<string, unknown>): void;
  info(message: string, fields?: Record<string, unknown>): void;
  warn(message: string, fields?: Record<string, unknown>): void;
  error(message: string, fields?: Record<string, unknown>): void;
  child(bindings: Record<string, unknown>): Logger;
}

export type LogSink = (line: string) => void;

export function redactValue(value: unknown, depth = 0): unknown {
  if (depth > 4) return '[depth]';
  if (typeof value === 'string') return value;
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => redactValue(item, depth + 1));
  const source = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(source)) {
    out[key] =
      SECRET_KEY_RE.test(key) || SENSITIVE_HEADERS.has(key.toLowerCase())
        ? REDACTED
        : redactValue(inner, depth + 1);
  }
  return out;
}

function serializeError(error: unknown): Record<string, unknown> {
  if (error instanceof Error) {
    return { name: error.name, message: error.message, stack: error.stack };
  }
  return { message: String(error) };
}

export function createLogger(options: {
  level: LogLevel;
  bindings?: Record<string, unknown>;
  sink?: LogSink;
  now?: () => Date;
}): Logger {
  const sink: LogSink = options.sink ?? ((line: string) => process.stdout.write(`${line}\n`));
  const now = options.now ?? (() => new Date());
  const bindings = options.bindings ?? {};

  const emit = (level: LogLevel, message: string, fields?: Record<string, unknown>): void => {
    if (LEVELS[level] < LEVELS[options.level]) return;
    const record: Record<string, unknown> = {
      time: now().toISOString(),
      level,
      msg: message,
      ...(redactValue(bindings) as Record<string, unknown>),
      ...(fields ? (redactValue(fields) as Record<string, unknown>) : {}),
    };
    if (record['err']) record['err'] = serializeError(fields?.['err']);
    try {
      sink(JSON.stringify(record));
    } catch {
      sink(JSON.stringify({ time: now().toISOString(), level, msg: message }));
    }
  };

  return {
    level: options.level,
    debug: (message, fields) => emit('debug', message, fields),
    info: (message, fields) => emit('info', message, fields),
    warn: (message, fields) => emit('warn', message, fields),
    error: (message, fields) => emit('error', message, fields),
    child: (extra) =>
      createLogger({
        ...options,
        level: options.level,
        sink,
        now,
        bindings: { ...bindings, ...extra },
      }),
  };
}

export const silentLogger: Logger = createLogger({ level: 'error', sink: () => {} });
