import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs/promises';
import { isCanonicalUuid, type Config } from '../config.js';
import type { Logger } from '../logger.js';
import { listDirEntries, readFileOrNull, writeJsonAtomic } from './fsAtomic.js';
import type { Paths } from './paths.js';

export const SESSION_COOKIE = 'chatds_session';

export interface SessionRecord {
  version: 1;
  userId: string;
  tokenHash: string;
  csrfToken: string;
  createdAt: string;
  lastSeenAt: string;
  idleExpiresAt: string;
  absoluteExpiresAt: string;
}

export interface IssuedSession {
  token: string;
  record: SessionRecord;
}

const TOKEN_BYTES = 32;

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function newToken(): string {
  return randomBytes(TOKEN_BYTES).toString('base64url');
}

export function newCsrfToken(): string {
  return randomBytes(TOKEN_BYTES).toString('base64url');
}

export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

/**
 * Server-side sessions. Only the SHA-256 of the cookie token is stored, so a
 * leaked data directory cannot be replayed as a session. Sessions are
 * disposable state: losing them logs everyone out and loses no conversations.
 */
export class SessionStore {
  constructor(
    private readonly paths: Paths,
    private readonly logger: Logger,
    private readonly config: Config,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private ttlDates(): { idle: Date; absolute: Date } {
    const now = this.now().getTime();
    return {
      idle: new Date(now + this.config.sessionIdleTtlMs),
      absolute: new Date(now + this.config.sessionAbsoluteTtlMs),
    };
  }

  async create(userId: string): Promise<IssuedSession> {
    const token = newToken();
    const tokenHash = hashToken(token);
    const timestamp = this.now().toISOString();
    const ttl = this.ttlDates();
    const record: SessionRecord = {
      version: 1,
      userId,
      tokenHash,
      csrfToken: newCsrfToken(),
      createdAt: timestamp,
      lastSeenAt: timestamp,
      idleExpiresAt: ttl.idle.toISOString(),
      absoluteExpiresAt: ttl.absolute.toISOString(),
    };
    await writeJsonAtomic(this.paths.sessionFile(tokenHash), record);
    return { token, record };
  }

  /**
   * Loads a session by raw cookie token. Returns null when unknown, expired,
   * disabled, or deleted. Sliding idle expiry is refreshed at most once a minute
   * to avoid a write per request.
   */
  async get(token: string | undefined): Promise<SessionRecord | null> {
    if (!token || token.length < 20 || token.length > 200) return null;
    const tokenHash = hashToken(token);
    const raw = await readFileOrNull(this.paths.sessionFile(tokenHash));
    if (raw === null) return null;
    let record: SessionRecord;
    try {
      record = JSON.parse(raw) as SessionRecord;
    } catch {
      this.logger.warn('unreadable session record');
      return null;
    }
    if (record.version !== 1 || record.tokenHash !== tokenHash || !isCanonicalUuid(record.userId)) {
      return null;
    }
    const now = this.now();
    if (now.getTime() >= Date.parse(record.absoluteExpiresAt)) {
      await this.destroy(token);
      return null;
    }
    if (now.getTime() >= Date.parse(record.idleExpiresAt)) {
      await this.destroy(token);
      return null;
    }
    if (now.getTime() - Date.parse(record.lastSeenAt) > 60_000) {
      const ttl = this.ttlDates();
      const next: SessionRecord = {
        ...record,
        lastSeenAt: now.toISOString(),
        idleExpiresAt: new Date(
          Math.min(ttl.idle.getTime(), Date.parse(record.absoluteExpiresAt)),
        ).toISOString(),
      };
      await writeJsonAtomic(this.paths.sessionFile(tokenHash), next).catch((error: unknown) => {
        this.logger.warn('failed to refresh session timestamp', { err: error });
      });
      return next;
    }
    return record;
  }

  async destroy(token: string): Promise<void> {
    await fs.rm(this.paths.sessionFile(hashToken(token)), { force: true });
  }

  async destroyByHash(tokenHash: string): Promise<void> {
    await fs.rm(this.paths.sessionFile(tokenHash), { force: true });
  }

  async revokeAllForUser(userId: string, exceptTokenHash?: string): Promise<number> {
    let revoked = 0;
    for (const record of await this.allSessions()) {
      if (record.userId !== userId) continue;
      if (exceptTokenHash && record.tokenHash === exceptTokenHash) continue;
      await this.destroyByHash(record.tokenHash);
      revoked += 1;
    }
    return revoked;
  }

  async allSessions(): Promise<SessionRecord[]> {
    const sessions: SessionRecord[] = [];
    for (const dirent of await listDirEntries(this.paths.sessionsDir())) {
      if (!dirent.isFile() || !dirent.name.endsWith('.json')) continue;
      const raw = await readFileOrNull(`${this.paths.sessionsDir()}/${dirent.name}`);
      if (raw === null) continue;
      try {
        const record = JSON.parse(raw) as SessionRecord;
        if (record.version === 1 && typeof record.userId === 'string') sessions.push(record);
      } catch {
        // Ignore corrupt session files; they are disposable.
      }
    }
    return sessions;
  }

  async cleanup(): Promise<number> {
    const now = this.now().getTime();
    let removed = 0;
    for (const record of await this.allSessions()) {
      if (now >= Date.parse(record.absoluteExpiresAt) || now >= Date.parse(record.idleExpiresAt)) {
        await this.destroyByHash(record.tokenHash);
        removed += 1;
      }
    }
    return removed;
  }

  cookieOptions(): {
    httpOnly: true;
    sameSite: 'lax';
    secure: boolean;
    path: string;
    maxAge: number;
  } {
    return {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.config.isProduction,
      path: '/',
      maxAge: this.config.sessionAbsoluteTtlMs,
    };
  }
}
