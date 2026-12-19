import fs from 'node:fs/promises';
import type {
  ErrorCode,
  ProviderDto,
  ProviderModelsDto,
  ModelsResponseDto,
  ProviderStatus,
  TestConnectionDto,
} from '../../shared/api.js';
import type { Config } from '../config.js';
import { AppError } from '../errors.js';
import type { Logger } from '../logger.js';
import { readFileOrNull, writeJsonAtomic } from '../storage/fsAtomic.js';
import { modelKey, type SettingsStore } from '../storage/settings.js';
import type { Paths } from '../storage/paths.js';
import { ProviderHttpClient, ProviderCancelledError, type ModelInfo } from './client.js';
import { resolveEndpoint, validateUrlShape, type UrlPolicy } from './ssrf.js';

export interface ProviderRecord {
  id: string;
  name: string;
  kind: 'openai-compatible';
  baseUrl: string;
  apiKey: string | null;
  timeoutMs: number;
  contextTokens: number | null;
  capabilities: { vision: boolean; reasoning: boolean };
}

interface ProvidersFile {
  version: 1;
  providers: ProviderRecord[];
}

interface ModelCacheEntry {
  models: ModelInfo[];
  fetchedAt: number;
  lastSuccessAt: number | null;
  error: ErrorCode | null;
}

const MODELS_TTL_MS = 60_000;
const PROVIDER_ID_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;

export function slugifyProviderId(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return PROVIDER_ID_RE.test(slug) ? slug : 'provider';
}

export function parseProviderRecord(value: unknown): ProviderRecord {
  if (typeof value !== 'object' || value === null) throw new Error('provider must be an object');
  const record = value as Record<string, unknown>;
  const id = record['id'];
  const name = record['name'];
  const baseUrl = record['baseUrl'];
  const kind = record['kind'] ?? 'openai-compatible';
  if (typeof id !== 'string' || !PROVIDER_ID_RE.test(id)) throw new Error('invalid provider id');
  if (typeof name !== 'string' || name.length < 1 || name.length > 64) {
    throw new Error('invalid provider name');
  }
  if (typeof baseUrl !== 'string') throw new Error('invalid provider baseUrl');
  validateUrlShape(baseUrl);
  if (kind !== 'openai-compatible') throw new Error('unsupported provider kind');
  const apiKey = record['apiKey'];
  if (apiKey !== undefined && apiKey !== null && typeof apiKey !== 'string') {
    throw new Error('invalid provider apiKey');
  }
  if (typeof apiKey === 'string' && apiKey.length > 4096)
    throw new Error('provider apiKey too long');
  const timeoutMs = record['timeoutMs'];
  if (typeof timeoutMs !== 'number' || timeoutMs < 1000 || timeoutMs > 600_000) {
    throw new Error('invalid provider timeoutMs');
  }
  const contextTokens = record['contextTokens'];
  if (
    contextTokens !== undefined &&
    contextTokens !== null &&
    (typeof contextTokens !== 'number' || contextTokens < 128 || contextTokens > 4_000_000)
  ) {
    throw new Error('invalid provider contextTokens');
  }
  const capabilities = record['capabilities'];
  if (typeof capabilities !== 'object' || capabilities === null) {
    throw new Error('invalid provider capabilities');
  }
  const caps = capabilities as Record<string, unknown>;
  return {
    id,
    name,
    kind: 'openai-compatible',
    baseUrl,
    apiKey: typeof apiKey === 'string' && apiKey.length > 0 ? apiKey : null,
    timeoutMs,
    contextTokens: typeof contextTokens === 'number' ? contextTokens : null,
    capabilities: {
      vision: caps['vision'] === true,
      reasoning: caps['reasoning'] === true,
    },
  };
}

/**
 * Authoritative provider registry.
 *
 * `_system/providers.json` holds secrets. Model lists are cached per provider
 * with a TTL and stale-while-revalidate semantics: a failed refresh keeps the
 * last good list and never blocks startup or listing.
 */
export class ProviderRegistry {
  private records: ProviderRecord[] = [];
  private cache = new Map<string, ModelCacheEntry>();
  private refreshing = new Map<string, Promise<void>>();

  constructor(
    private readonly paths: Paths,
    private readonly logger: Logger,
    private readonly config: Config,
    private readonly settings: SettingsStore,
    private readonly resolver?: Parameters<typeof resolveEndpoint>[2],
    private readonly now: () => number = () => Date.now(),
  ) {}

  private get policy(): UrlPolicy {
    return {
      allowPrivate: this.config.allowPrivateProviderHosts,
      allowlist: this.config.providerHostAllowlist,
    };
  }

  async init(): Promise<void> {
    await fs.mkdir(this.paths.systemDir(), { recursive: true, mode: 0o700 });
    const raw = await readFileOrNull(this.paths.providersFile());
    if (raw === null) {
      const bootstrapped: ProviderRecord[] = [];
      if (this.config.llamaBaseUrl) {
        bootstrapped.push({
          id: 'local',
          name: 'Local llama.cpp',
          kind: 'openai-compatible',
          baseUrl: this.config.llamaBaseUrl,
          apiKey: this.config.llamaApiKey,
          timeoutMs: this.config.providerTimeoutMs,
          contextTokens: this.config.defaultContextTokens,
          capabilities: { vision: false, reasoning: true },
        });
      }
      await this.writeRecords(bootstrapped);
      this.records = bootstrapped;
      return;
    }
    await this.reload();
  }

  async reload(): Promise<void> {
    const raw = await readFileOrNull(this.paths.providersFile());
    if (raw === null) {
      this.records = [];
      return;
    }
    let parsed: ProvidersFile;
    try {
      parsed = JSON.parse(raw) as ProvidersFile;
    } catch {
      this.logger.error('providers.json is unparseable; no providers are available');
      this.records = [];
      return;
    }
    if (parsed.version !== 1 || !Array.isArray(parsed.providers)) {
      this.logger.error('providers.json has an unsupported shape; no providers are available');
      this.records = [];
      return;
    }
    const loaded: ProviderRecord[] = [];
    const ids = new Set<string>();
    for (const candidate of parsed.providers) {
      try {
        const record = parseProviderRecord(candidate);
        if (ids.has(record.id)) {
          this.logger.warn('duplicate provider id in providers.json; ignoring the later entry', {
            providerId: record.id,
          });
          continue;
        }
        ids.add(record.id);
        loaded.push(record);
      } catch (error) {
        this.logger.warn('invalid provider entry disabled', { err: error });
      }
    }
    this.records = loaded;
    this.cache.clear();
  }

  list(): ProviderRecord[] {
    return [...this.records];
  }

  get(providerId: string): ProviderRecord {
    const record = this.records.find((candidate) => candidate.id === providerId);
    if (!record) throw new AppError('PROVIDER_NOT_FOUND', 'Unknown provider');
    return record;
  }

  find(providerId: string): ProviderRecord | null {
    return this.records.find((candidate) => candidate.id === providerId) ?? null;
  }

  statusFor(providerId: string): ProviderStatus {
    const entry = this.cache.get(providerId);
    if (!entry) return 'unavailable';
    if (entry.error && entry.lastSuccessAt === null) return 'unavailable';
    if (entry.error) return 'stale';
    return 'ok';
  }

  publicList(): ProviderDto[] {
    return this.records.map((record) => ({
      id: record.id,
      name: record.name,
      status: this.statusFor(record.id),
      capabilities: { ...record.capabilities },
    }));
  }

  createClient(providerId: string): ProviderHttpClient {
    return this.clientFor(this.get(providerId));
  }

  private clientFor(record: ProviderRecord): ProviderHttpClient {
    return new ProviderHttpClient(
      {
        id: record.id,
        name: record.name,
        baseUrl: record.baseUrl,
        apiKey: record.apiKey,
        timeoutMs: record.timeoutMs,
        contextTokens: record.contextTokens,
        capabilities: record.capabilities,
      },
      this.policy,
      this.config.maxProviderResponseBytes,
      this.logger.child({ providerId: record.id }),
      this.resolver,
    );
  }

  private async refreshModels(providerId: string): Promise<void> {
    const existing = this.refreshing.get(providerId);
    if (existing) return existing;
    const record = this.records.find((candidate) => candidate.id === providerId);
    if (!record) return;
    const task = (async () => {
      const previous = this.cache.get(providerId);
      try {
        const models = await this.clientFor(record).listModels();
        this.cache.set(providerId, {
          models,
          fetchedAt: this.now(),
          lastSuccessAt: this.now(),
          error: null,
        });
        this.logger.info('provider models refreshed', {
          providerId,
          models: models.length,
        });
      } catch (error) {
        const code = error instanceof AppError ? error.code : 'PROVIDER_ERROR';
        if (error instanceof ProviderCancelledError) return;
        this.cache.set(providerId, {
          models: previous?.models ?? [],
          fetchedAt: this.now(),
          lastSuccessAt: previous?.lastSuccessAt ?? null,
          error: code,
        });
        this.logger.warn('provider model refresh failed', {
          providerId,
          name: record.name,
          baseUrl: record.baseUrl,
          code,
          detail: error instanceof AppError ? error.message : 'Unexpected provider error',
        });
      }
    })().finally(() => this.refreshing.delete(providerId));
    this.refreshing.set(providerId, task);
    return task;
  }

  async modelsForProvider(
    providerId: string,
    options: { includeHidden?: boolean } = {},
  ): Promise<ProviderModelsDto> {
    const record = this.get(providerId);
    let entry = this.cache.get(providerId);
    if (!entry || this.now() - entry.fetchedAt > MODELS_TTL_MS) {
      await this.refreshModels(providerId);
      entry = this.cache.get(providerId);
    }
    const hidden = options.includeHidden ? [] : ((await this.settings.get()).hiddenModels ?? []);
    const models = (entry?.models ?? [])
      .filter((model) => options.includeHidden || !hidden.includes(modelKey(providerId, model.id)))
      .map((model) => ({
        id: model.id,
        providerId,
        name: model.name ?? model.id,
        contextTokens: model.contextTokens ?? record.contextTokens,
        capabilities: { ...record.capabilities },
      }));
    const status = this.statusFor(providerId);
    return {
      id: record.id,
      name: record.name,
      status,
      stale: status === 'stale',
      capabilities: { ...record.capabilities },
      models,
      error: entry?.error ?? null,
    };
  }

  async allModels(options: { includeHidden?: boolean } = {}): Promise<ModelsResponseDto> {
    const providers: ProviderModelsDto[] = [];
    for (const record of this.records) {
      providers.push(await this.modelsForProvider(record.id, options));
    }
    return { providers };
  }

  async resolveModel(
    providerId: string,
    modelId: string,
    options: { includeHidden?: boolean; refreshOnMiss?: boolean } = {},
  ): Promise<{ provider: ProviderRecord; model: ModelInfo }> {
    const provider = this.get(providerId);
    let entry = this.cache.get(providerId);
    const findModel = (): ModelInfo | undefined =>
      entry?.models.find((model) => model.id === modelId);
    if (!entry) {
      await this.refreshModels(providerId);
      entry = this.cache.get(providerId);
    }
    let model = findModel();
    if (!model && options.refreshOnMiss !== false) {
      await this.refreshModels(providerId);
      entry = this.cache.get(providerId);
      model = findModel();
    }
    if (!model) throw new AppError('MODEL_NOT_FOUND', 'Unknown model for that provider');
    if (!options.includeHidden && (await this.settings.isModelHidden(providerId, modelId))) {
      throw new AppError('MODEL_NOT_FOUND', 'Unknown model for that provider');
    }
    return { provider, model };
  }

  async refreshProvider(providerId: string): Promise<void> {
    this.get(providerId);
    await this.refreshModels(providerId);
  }

  async testConnection(providerId: string): Promise<TestConnectionDto> {
    const record = this.get(providerId);
    const started = this.now();
    try {
      const models = await this.clientFor(record).listModels();
      return {
        ok: true,
        latencyMs: Math.max(0, this.now() - started),
        modelCount: models.length,
        error: null,
      };
    } catch (error) {
      return {
        ok: false,
        latencyMs: Math.max(0, this.now() - started),
        modelCount: 0,
        error: error instanceof AppError ? error.code : 'PROVIDER_ERROR',
      };
    }
  }

  async create(input: {
    id?: string;
    name: string;
    baseUrl: string;
    apiKey?: string | null;
    timeoutMs?: number;
    contextTokens?: number | null;
    capabilities?: { vision?: boolean; reasoning?: boolean };
  }): Promise<ProviderRecord> {
    const id = input.id ?? (await this.uniqueId(slugifyProviderId(input.name)));
    const record = parseProviderRecord({
      id,
      name: input.name,
      kind: 'openai-compatible',
      baseUrl: input.baseUrl,
      apiKey: input.apiKey ?? null,
      timeoutMs: input.timeoutMs ?? this.config.providerTimeoutMs,
      contextTokens: input.contextTokens ?? null,
      capabilities: {
        vision: input.capabilities?.vision === true,
        reasoning: input.capabilities?.reasoning === true,
      },
    });
    await this.validateEndpoint(record.baseUrl);
    if (this.records.some((candidate) => candidate.id === id)) {
      throw new AppError('CONFLICT', 'A provider with that id already exists');
    }
    const next = [...this.records, record];
    await this.writeRecords(next);
    this.records = next;
    this.cache.delete(id);
    void this.refreshModels(id);
    return record;
  }

  async update(
    providerId: string,
    patch: {
      name?: string;
      baseUrl?: string;
      apiKey?: string | null;
      clearApiKey?: boolean;
      timeoutMs?: number;
      contextTokens?: number | null;
      capabilities?: { vision?: boolean; reasoning?: boolean };
    },
  ): Promise<ProviderRecord> {
    const existing = this.get(providerId);
    const apiKey =
      patch.clearApiKey === true
        ? null
        : typeof patch.apiKey === 'string' && patch.apiKey.length > 0
          ? patch.apiKey
          : existing.apiKey;
    const record = parseProviderRecord({
      ...existing,
      name: patch.name ?? existing.name,
      baseUrl: patch.baseUrl ?? existing.baseUrl,
      apiKey,
      timeoutMs: patch.timeoutMs ?? existing.timeoutMs,
      contextTokens:
        patch.contextTokens === undefined ? existing.contextTokens : patch.contextTokens,
      capabilities: {
        vision: patch.capabilities?.vision ?? existing.capabilities.vision,
        reasoning: patch.capabilities?.reasoning ?? existing.capabilities.reasoning,
      },
    });
    if (record.baseUrl !== existing.baseUrl) await this.validateEndpoint(record.baseUrl);
    const next = this.records.map((candidate) =>
      candidate.id === providerId ? record : candidate,
    );
    await this.writeRecords(next);
    this.records = next;
    this.cache.delete(providerId);
    if (record.baseUrl !== existing.baseUrl) void this.refreshModels(providerId);
    return record;
  }

  async remove(providerId: string): Promise<void> {
    this.get(providerId);
    const next = this.records.filter((candidate) => candidate.id !== providerId);
    await this.writeRecords(next);
    this.records = next;
    this.cache.delete(providerId);
  }

  private async uniqueId(candidate: string): Promise<string> {
    let id = candidate;
    let suffix = 2;
    while (this.records.some((record) => record.id === id)) {
      id = `${candidate.slice(0, 28)}-${suffix}`;
      suffix += 1;
    }
    return id;
  }

  private async validateEndpoint(baseUrl: string): Promise<void> {
    validateUrlShape(baseUrl);
    await resolveEndpoint(baseUrl, this.policy, this.resolver);
  }

  private async writeRecords(records: ProviderRecord[]): Promise<void> {
    const payload: ProvidersFile = { version: 1, providers: records };
    await writeJsonAtomic(this.paths.providersFile(), payload);
  }
}
