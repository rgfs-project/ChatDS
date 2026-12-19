import fs from 'node:fs/promises';
import type { AdminSettingsDto, AdminAuditEntryDto } from '../../shared/api.js';
import type { Config } from '../config.js';
import type { Logger } from '../logger.js';
import { writeJsonAtomic, readFileOrNull } from './fsAtomic.js';
import type { Paths } from './paths.js';

export interface StoredSettings {
  version: 1;
  registrationMode?: 'open' | 'closed';
  defaultProviderId?: string | null;
  defaultModelId?: string | null;
  hiddenModels?: string[];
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

  async init(): Promise<void> {
    await fs.mkdir(this.paths.systemDir(), { recursive: true, mode: 0o700 });
  }

  async get(): Promise<StoredSettings> {
    const raw = await readFileOrNull(this.paths.settingsFile());
    if (raw === null) return { version: 1 };
    try {
      const parsed = JSON.parse(raw) as StoredSettings;
      if (parsed.version !== 1) return { version: 1 };
      return parsed;
    } catch {
      this.logger.warn('settings file is unparseable; using defaults');
      return { version: 1 };
    }
  }

  async update(patch: Partial<Omit<StoredSettings, 'version'>>): Promise<StoredSettings> {
    const current = await this.get();
    const next: StoredSettings = {
      ...current,
      ...patch,
      version: 1,
      attachments: { ...current.attachments, ...patch.attachments },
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
