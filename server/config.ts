import path from 'node:path';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export type NodeEnv = 'development' | 'test' | 'production';

export interface Config {
  readonly version: string;
  readonly nodeEnv: NodeEnv;
  readonly isProduction: boolean;
  readonly port: number;
  readonly dataDir: string;
  readonly logLevel: LogLevel;
  readonly trustProxy: boolean;
  readonly jsonBodyLimitBytes: number;
  readonly llamaBaseUrl: string | null;
  readonly llamaApiKey: string | null;
  readonly providerTimeoutMs: number;
  readonly defaultContextTokens: number;
  readonly maxOutputTokens: number;
  readonly localUserId: string | null;
  readonly registrationMode: 'open' | 'closed';
  readonly sessionAbsoluteTtlMs: number;
  readonly sessionIdleTtlMs: number;
  readonly allowPrivateProviderHosts: boolean;
  readonly providerHostAllowlist: string[];
  readonly generationCheckpointMs: number;
  readonly sseReplayEvents: number;
  readonly generationRetentionMs: number;
  readonly attachmentPendingTtlMs: number;
  readonly maxAttachmentSize: number;
  readonly maxAttachmentsPerMessage: number;
  readonly maxTotalAttachmentBytesPerUser: number;
  readonly maxInlinedTextBytes: number;
  readonly maxImagePixels: number;
  readonly maxConcurrentGenerationsPerUser: number;
  readonly maxSsePerUser: number;
  readonly maxSseGlobal: number;
  readonly maxProviderResponseBytes: number;
  readonly rateLimitEnabled: boolean;
}

export class ConfigError extends Error {
  constructor(public readonly problems: string[]) {
    super(`Invalid configuration:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    this.name = 'ConfigError';
  }
}

type Env = Record<string, string | undefined>;

const DEFAULTS = {
  PORT: '3000',
  DATA_DIR: './data',
  NODE_ENV: 'development',
  LOG_LEVEL: 'info',
  JSON_BODY_LIMIT_BYTES: '1048576',
  PROVIDER_TIMEOUT_MS: '120000',
  DEFAULT_CONTEXT_TOKENS: '4096',
  MAX_OUTPUT_TOKENS: '2048',
  REGISTRATION_MODE: 'closed',
  SESSION_ABSOLUTE_TTL: '604800000',
  SESSION_IDLE_TTL: '86400000',
  ALLOW_PRIVATE_PROVIDER_HOSTS: 'true',
  GENERATION_CHECKPOINT_MS: '1000',
  SSE_REPLAY_EVENTS: '2000',
  GENERATION_RETENTION_MS: '3600000',
  ATTACHMENT_PENDING_TTL: '3600000',
  MAX_ATTACHMENT_SIZE: '10485760',
  MAX_ATTACHMENTS_PER_MESSAGE: '10',
  MAX_TOTAL_ATTACHMENT_BYTES_PER_USER: '104857600',
  MAX_INLINED_TEXT_BYTES: '32768',
  MAX_IMAGE_PIXELS: '40000000',
  MAX_CONCURRENT_GENERATIONS_PER_USER: '2',
  MAX_SSE_PER_USER: '100',
  MAX_SSE_GLOBAL: '500',
  MAX_PROVIDER_RESPONSE_BYTES: '16777216',
  RATE_LIMIT_ENABLED: 'true',
} as const;

export function loadConfig(env: Env = process.env): Config {
  const problems: string[] = [];

  const readString = (name: keyof typeof DEFAULTS | string, fallback: string): string => {
    const raw = env[name];
    if (raw === undefined || raw.trim() === '') return fallback;
    return raw.trim();
  };

  const readInt = (name: string, fallback: string, min: number, max: number): number => {
    const raw = readString(name, fallback);
    if (!/^\d+$/.test(raw)) {
      problems.push(`${name} must be an integer, received "${raw}"`);
      return min;
    }
    const value = Number.parseInt(raw, 10);
    if (value < min || value > max) {
      problems.push(`${name} must be between ${min} and ${max}, received ${value}`);
      return min;
    }
    return value;
  };

  const readBool = (name: string, fallback: string): boolean => {
    const raw = readString(name, fallback).toLowerCase();
    if (raw === 'true' || raw === '1' || raw === 'yes') return true;
    if (raw === 'false' || raw === '0' || raw === 'no') return false;
    problems.push(`${name} must be true or false, received "${raw}"`);
    return false;
  };

  const readEnum = <T extends string>(name: string, fallback: string, allowed: readonly T[]): T => {
    const raw = readString(name, fallback);
    if (!(allowed as readonly string[]).includes(raw)) {
      problems.push(`${name} must be one of ${allowed.join(', ')}, received "${raw}"`);
      return allowed[0] as T;
    }
    return raw as T;
  };

  const nodeEnv = readEnum<NodeEnv>('NODE_ENV', DEFAULTS.NODE_ENV, [
    'development',
    'test',
    'production',
  ]);
  const logLevel = readEnum<LogLevel>('LOG_LEVEL', DEFAULTS.LOG_LEVEL, [
    'debug',
    'info',
    'warn',
    'error',
  ]);

  const port = readInt('PORT', DEFAULTS.PORT, 0, 65535);
  const dataDirRaw = readString('DATA_DIR', DEFAULTS.DATA_DIR);
  const dataDir = path.resolve(dataDirRaw);

  const registrationMode = readEnum<'open' | 'closed'>(
    'REGISTRATION_MODE',
    DEFAULTS.REGISTRATION_MODE,
    ['open', 'closed'],
  );

  const localUserId = readString('LOCAL_USER_ID', '');
  if (localUserId && !isCanonicalUuid(localUserId)) {
    problems.push('LOCAL_USER_ID must be a canonical lowercase UUID');
  }

  const allowlist = readString('PROVIDER_HOST_ALLOWLIST', '')
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.length > 0);

  const llamaBaseUrl = readString('LLAMA_BASE_URL', '');
  if (llamaBaseUrl) {
    try {
      const parsed = new URL(llamaBaseUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        problems.push('LLAMA_BASE_URL must use http or https');
      }
    } catch {
      problems.push(`LLAMA_BASE_URL is not a valid URL: "${llamaBaseUrl}"`);
    }
  }

  const config: Config = {
    version: env.npm_package_version ?? '1.0.0',
    nodeEnv,
    isProduction: nodeEnv === 'production',
    port,
    dataDir,
    logLevel,
    trustProxy: readBool('TRUST_PROXY', 'false'),
    jsonBodyLimitBytes: readInt(
      'JSON_BODY_LIMIT_BYTES',
      DEFAULTS.JSON_BODY_LIMIT_BYTES,
      1024,
      64 * 1024 * 1024,
    ),
    llamaBaseUrl: llamaBaseUrl || null,
    llamaApiKey: readString('LLAMA_API_KEY', '') || null,
    providerTimeoutMs: readInt(
      'PROVIDER_TIMEOUT_MS',
      DEFAULTS.PROVIDER_TIMEOUT_MS,
      1000,
      3_600_000,
    ),
    defaultContextTokens: readInt(
      'DEFAULT_CONTEXT_TOKENS',
      DEFAULTS.DEFAULT_CONTEXT_TOKENS,
      128,
      4_000_000,
    ),
    maxOutputTokens: readInt('MAX_OUTPUT_TOKENS', DEFAULTS.MAX_OUTPUT_TOKENS, 1, 1_000_000),
    localUserId: localUserId || null,
    registrationMode,
    sessionAbsoluteTtlMs: readInt(
      'SESSION_ABSOLUTE_TTL',
      DEFAULTS.SESSION_ABSOLUTE_TTL,
      60_000,
      365 * 24 * 3600_000,
    ),
    sessionIdleTtlMs: readInt(
      'SESSION_IDLE_TTL',
      DEFAULTS.SESSION_IDLE_TTL,
      60_000,
      365 * 24 * 3600_000,
    ),
    allowPrivateProviderHosts: readBool(
      'ALLOW_PRIVATE_PROVIDER_HOSTS',
      DEFAULTS.ALLOW_PRIVATE_PROVIDER_HOSTS,
    ),
    providerHostAllowlist: allowlist,
    generationCheckpointMs: readInt(
      'GENERATION_CHECKPOINT_MS',
      DEFAULTS.GENERATION_CHECKPOINT_MS,
      100,
      60_000,
    ),
    sseReplayEvents: readInt('SSE_REPLAY_EVENTS', DEFAULTS.SSE_REPLAY_EVENTS, 10, 100_000),
    generationRetentionMs: readInt(
      'GENERATION_RETENTION_MS',
      DEFAULTS.GENERATION_RETENTION_MS,
      1000,
      30 * 24 * 3600_000,
    ),
    attachmentPendingTtlMs: readInt(
      'ATTACHMENT_PENDING_TTL',
      DEFAULTS.ATTACHMENT_PENDING_TTL,
      60_000,
      30 * 24 * 3600_000,
    ),
    maxAttachmentSize: readInt(
      'MAX_ATTACHMENT_SIZE',
      DEFAULTS.MAX_ATTACHMENT_SIZE,
      1024,
      512 * 1024 * 1024,
    ),
    maxAttachmentsPerMessage: readInt(
      'MAX_ATTACHMENTS_PER_MESSAGE',
      DEFAULTS.MAX_ATTACHMENTS_PER_MESSAGE,
      1,
      10,
    ),
    maxTotalAttachmentBytesPerUser: readInt(
      'MAX_TOTAL_ATTACHMENT_BYTES_PER_USER',
      DEFAULTS.MAX_TOTAL_ATTACHMENT_BYTES_PER_USER,
      1024,
      100 * 1024 * 1024 * 1024,
    ),
    maxInlinedTextBytes: readInt(
      'MAX_INLINED_TEXT_BYTES',
      DEFAULTS.MAX_INLINED_TEXT_BYTES,
      1024,
      4 * 1024 * 1024,
    ),
    maxImagePixels: readInt('MAX_IMAGE_PIXELS', DEFAULTS.MAX_IMAGE_PIXELS, 10_000, 1_000_000_000),
    maxConcurrentGenerationsPerUser: readInt(
      'MAX_CONCURRENT_GENERATIONS_PER_USER',
      DEFAULTS.MAX_CONCURRENT_GENERATIONS_PER_USER,
      1,
      100,
    ),
    maxSsePerUser: readInt('MAX_SSE_PER_USER', DEFAULTS.MAX_SSE_PER_USER, 1, 10_000),
    maxSseGlobal: readInt('MAX_SSE_GLOBAL', DEFAULTS.MAX_SSE_GLOBAL, 1, 100_000),
    maxProviderResponseBytes: readInt(
      'MAX_PROVIDER_RESPONSE_BYTES',
      DEFAULTS.MAX_PROVIDER_RESPONSE_BYTES,
      1024,
      1024 * 1024 * 1024,
    ),
    rateLimitEnabled: readBool('RATE_LIMIT_ENABLED', DEFAULTS.RATE_LIMIT_ENABLED),
  };

  if (problems.length > 0) throw new ConfigError(problems);
  return config;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function isCanonicalUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}
