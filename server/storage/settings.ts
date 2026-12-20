import fs from 'node:fs/promises';
import type { AdminSettingsDto, AdminAuditEntryDto } from '../../shared/api.js';
import type { Config } from '../config.js';
import type { Logger } from '../logger.js';
import { AppError } from '../errors.js';
import { writeJsonAtomic, readFileOrNull } from './fsAtomic.js';
import type { Paths } from './paths.js';

export interface StoredSettings {
  version: 1;
  registrationMode?: 'open' | 'closed';
  defaultProviderId?: string | null;
  defaultModelId?: string | null;
  hiddenModels?: string[];
  kiwix?: {
    baseUrl?: string | null;
    books?: string[];
  };
  attachments?: {
    maxFileSize?: number;
    maxPerMessage?: number;
    maxTotalBytesPerUser?: number;
    maxInlinedTextBytes?: number;
  };
}

export interface AttachmentLimits {
  maxFileSize: number;
  maxPerMessage: number;
  maxTotalBytesPerUser: number;
  maxInlinedTextBytes: number;
}

export function modelKey(providerId: string, modelId: string): string {
  return `${providerId}/${modelId}`;
}

export class SettingsStore {
  constructor(
    private readonly paths: Paths,
    private readonly logger: Logger,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /**
   * Called once at boot: an unreadable settings file fails startup with the path
   * in the message, rather than serving a server that silently ignores the
   * operator's configuration.
   */
  async init(): Promise<void> {
    await fs.mkdir(this.paths.systemDir(), { recursive: true, mode: 0o700 });
    await this.read();
  }

  /**
   * Settings are the one file the app both reads and rewrites at runtime, so a
   * file this build cannot read is never turned into defaults: that would erase
   * registration mode, the default model and every attachment limit on the next
   * save. An unknown or corrupt file stops the store instead. A later schema gets
   * a branch here that migrates `parsed` forward; today there is one version.
   */
  private async read(): Promise<StoredSettings> {
    const raw = await readFileOrNull(this.paths.settingsFile());
    if (raw === null) return { version: 1 };
    let parsed: StoredSettings;
    try {
      parsed = JSON.parse(raw) as StoredSettings;
    } catch {
      throw new AppError(
        'CONFLICT',
        `The settings file is not valid JSON: ${this.paths.settingsFile()}. Repair or remove it, then restart.`,
      );
    }
    if (parsed.version !== 1) {
      throw new AppError(
        'CONFLICT',
        `The settings file was written by a different version (${String(
          parsed.version,
        )}): ${this.paths.settingsFile()}. This build reads version 1; migrate or remove the file, then restart.`,
      );
    }
    return parsed;
  }

  async get(): Promise<StoredSettings> {
    return this.read();
  }

  async update(patch: Partial<Omit<StoredSettings, 'version'>>): Promise<StoredSettings> {
    const current = await this.read();
    const next: StoredSettings = {
      ...current,
      ...patch,
      version: 1,
      attachments: { ...current.attachments, ...patch.attachments },
      kiwix: { ...current.kiwix, ...patch.kiwix },
    };
    await writeJsonAtomic(this.paths.settingsFile(), next);
    return next;
  }

  async registrationMode(config: Config): Promise<'open' | 'closed'> {
    const settings = await this.get();
    return settings.registrationMode ?? config.registrationMode;
  }

  async attachmentLimits(config: Config): Promise<AttachmentLimits> {
    const settings = await this.get();
    return {
      maxFileSize: settings.attachments?.maxFileSize ?? config.maxAttachmentSize,
      maxPerMessage: Math.min(
        settings.attachments?.maxPerMessage ?? config.maxAttachmentsPerMessage,
        10,
      ),
      maxTotalBytesPerUser:
        settings.attachments?.maxTotalBytesPerUser ?? config.maxTotalAttachmentBytesPerUser,
      maxInlinedTextBytes: settings.attachments?.maxInlinedTextBytes ?? config.maxInlinedTextBytes,
    };
  }

  /** The offline library, if an admin configured one. Empty books means "search what is in it". */
  kiwix(): Promise<{ baseUrl: string | null; books: string[] }> {
    return this.get().then((settings) => ({
      baseUrl: settings.kiwix?.baseUrl?.trim() ? settings.kiwix.baseUrl.trim() : null,
      books: (settings.kiwix?.books ?? []).filter((book) => book.trim().length > 0),
    }));
  }

  async isModelHidden(providerId: string, modelId: string): Promise<boolean> {
    const settings = await this.get();
    return (settings.hiddenModels ?? []).includes(modelKey(providerId, modelId));
  }

  async toDto(config: Config): Promise<AdminSettingsDto> {
    const settings = await this.get();
    return {
      registrationMode: await this.registrationMode(config),
      defaultProviderId: settings.defaultProviderId ?? null,
      defaultModelId: settings.defaultModelId ?? null,
      hiddenModels: settings.hiddenModels ?? [],
      attachments: await this.attachmentLimits(config),
      kiwix: await this.kiwix(),
    };
  }

  timestamp(): string {
    return this.now().toISOString();
  }
}

export class AuditStore {
  constructor(
    private readonly paths: Paths,
    private readonly logger: Logger,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async record(entry: {
    actor: string;
    action: string;
    target: string;
    outcome: AdminAuditEntryDto['outcome'];
  }): Promise<void> {
    const at = this.now().toISOString();
    const month = at.slice(0, 7);
    const line = JSON.stringify({
      at,
      actor: entry.actor,
      action: entry.action,
      target: entry.target,
      outcome: entry.outcome,
    });
    try {
      await fs.mkdir(this.paths.auditDir(), { recursive: true, mode: 0o700 });
      await fs.appendFile(this.paths.auditFile(month), `${line}\n`, { mode: 0o600 });
    } catch (error) {
      this.logger.warn('failed to write audit entry', { err: error });
    }
  }

  async list(limit = 100): Promise<AdminAuditEntryDto[]> {
    const months = new Set<string>();
    const now = this.now();
    for (let offset = 0; offset < 3; offset += 1) {
      const date = new Date(now.getFullYear(), now.getMonth() - offset, 1);
      months.add(`${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`);
    }
    const entries: AdminAuditEntryDto[] = [];
    for (const month of months) {
      const raw = await readFileOrNull(this.paths.auditFile(month));
      if (raw === null) continue;
      for (const line of raw.split('\n')) {
        if (line.trim() === '') continue;
        try {
          const parsed = JSON.parse(line) as AdminAuditEntryDto;
          if (
            typeof parsed.at === 'string' &&
            typeof parsed.actor === 'string' &&
            typeof parsed.action === 'string' &&
            typeof parsed.target === 'string' &&
            (parsed.outcome === 'ok' || parsed.outcome === 'denied' || parsed.outcome === 'error')
          ) {
            entries.push(parsed);
          }
        } catch {
          // Ignore an unreadable line; the audit log is append-only.
        }
      }
    }
    return entries.sort((a, b) => b.at.localeCompare(a.at)).slice(0, Math.min(limit, 1000));
  }
}
