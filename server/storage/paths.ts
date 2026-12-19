import path from 'node:path';
import { isCanonicalUuid } from '../config.js';

const SYSTEM_FILES = new Set([
  'providers.json',
  'settings.json',
  'users.index.json',
  'index.dirty',
]);

/**
 * The single place where filesystem paths are constructed.
 *
 * Every identifier is validated against a strict grammar before it is joined,
 * and every resolved path is asserted to stay inside DATA_DIR. No
 * request-controlled string can reach the filesystem as a path segment.
 */
export class Paths {
  readonly root: string;

  constructor(root: string) {
    this.root = path.resolve(root);
  }

  private inside(...segments: string[]): string {
    const resolved = path.resolve(this.root, ...segments);
    const prefix = this.root.endsWith(path.sep) ? this.root : this.root + path.sep;
    if (resolved !== this.root && !resolved.startsWith(prefix)) {
      throw new Error('Resolved path escapes DATA_DIR');
    }
    return resolved;
  }

  dataDir(): string {
    return this.root;
  }

  userDir(userId: string): string {
    assertUuid(userId, 'userId');
    return this.inside(userId);
  }

  userFile(userId: string): string {
    assertUuid(userId, 'userId');
    return this.inside(userId, 'user.json');
  }

  chatsDir(userId: string): string {
    return this.inside(this.userDir(userId), 'chats');
  }

  conversationFile(userId: string, conversationId: string): string {
    assertUuid(conversationId, 'conversationId');
    return this.inside(this.chatsDir(userId), `${conversationId}.md`);
  }

  indexDir(userId: string): string {
    return this.inside(this.userDir(userId), 'index');
  }

  indexFile(userId: string): string {
    return this.inside(this.indexDir(userId), 'chats.json');
  }

  indexDirtyFile(userId: string): string {
    return this.inside(this.indexDir(userId), 'dirty');
  }

  attachmentsDir(userId: string): string {
    return this.inside(this.userDir(userId), 'attachments');
  }

  attachmentDir(userId: string, attachmentId: string): string {
    assertUuid(attachmentId, 'attachmentId');
    return this.inside(this.attachmentsDir(userId), attachmentId);
  }

  attachmentBlob(userId: string, attachmentId: string): string {
    return this.inside(this.attachmentDir(userId, attachmentId), 'blob');
  }

  attachmentMeta(userId: string, attachmentId: string): string {
    return this.inside(this.attachmentDir(userId, attachmentId), 'meta.json');
  }

  systemDir(): string {
    return this.inside('_system');
  }

  systemFile(name: string): string {
    if (!SYSTEM_FILES.has(name)) throw new Error(`Unknown system file: ${name}`);
    return this.inside('_system', name);
  }

  usersIndexFile(): string {
    return this.systemFile('users.index.json');
  }

  providersFile(): string {
    return this.systemFile('providers.json');
  }

  settingsFile(): string {
    return this.systemFile('settings.json');
  }

  sessionsDir(): string {
    return this.inside('_system', 'sessions');
  }

  sessionFile(tokenHash: string): string {
    if (!/^[0-9a-f]{64}$/.test(tokenHash)) throw new Error('session hash must be 64 hex chars');
    return this.inside(this.sessionsDir(), `${tokenHash}.json`);
  }

  generationsDir(): string {
    return this.inside('_system', 'generations');
  }

  generationFile(generationId: string): string {
    assertUuid(generationId, 'generationId');
    return this.inside(this.generationsDir(), `${generationId}.json`);
  }

  auditDir(): string {
    return this.inside('_system', 'audit');
  }

  auditFile(month: string): string {
    if (!/^\d{4}-\d{2}$/.test(month)) throw new Error('audit month must be YYYY-MM');
    return this.inside(this.auditDir(), `${month}.jsonl`);
  }

  /** Validates a user-facing file name (display metadata only, never a path). */
  static isSafeDisplayFilename(name: string): boolean {
    return (
      typeof name === 'string' &&
      name.length > 0 &&
      name.length <= 255 &&
      // eslint-disable-next-line no-control-regex
      !/[/\\\u0000-\u001f\u007f]/.test(name) &&
      name !== '.' &&
      name !== '..'
    );
  }

  /** Validates a top-level entry name discovered during startup scans. */
  static classifyTopLevel(entry: string): 'user' | 'system' | 'gitkeep' | 'unknown' {
    if (entry === '_system') return 'system';
    if (entry === '.gitkeep') return 'gitkeep';
    if (isCanonicalUuid(entry)) return 'user';
    return 'unknown';
  }
}

export function assertUuid(value: string, label: string): void {
  if (!isCanonicalUuid(value)) throw new Error(`${label} must be a canonical lowercase UUID`);
}

export function newUuid(): string {
  return globalThis.crypto.randomUUID();
}
