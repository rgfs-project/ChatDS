import { hash as argonHash, verify as argonVerify } from '@node-rs/argon2';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Role, UserStatus } from '../../shared/api.js';
import { isCanonicalUuid, type Config } from '../config.js';
import { AppError, notFound } from '../errors.js';
import type { Logger } from '../logger.js';
import { listDirEntries, readFileOrNull, writeJsonAtomic } from './fsAtomic.js';
import { KeyedLock } from './locks.js';
import { newUuid, type Paths } from './paths.js';

export interface UserRecord {
  id: string;
  username: string;
  role: Role;
  status: UserStatus;
  passwordHash: string;
  createdAt: string;
  updatedAt: string;
}

interface UsersIndex {
  version: 1;
  users: Record<string, string>;
}

const USERNAME_RE = /^[a-z0-9_.-]{3,32}$/i;
// @node-rs/argon2 v2 defaults to Argon2id; the parameters below follow OWASP guidance.
const ARGON_OPTIONS = {
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

export function validateUsername(username: string): void {
  if (!USERNAME_RE.test(username)) {
    throw new AppError(
      'VALIDATION',
      'Username must be 3-32 characters using letters, digits, dot, dash, or underscore',
    );
  }
}

export function validatePassword(password: string): void {
  if (password.length < 10 || password.length > 200) {
    throw new AppError('VALIDATION', 'Password must be between 10 and 200 characters');
  }
}

export async function hashPassword(password: string): Promise<string> {
  return argonHash(password, ARGON_OPTIONS);
}

export class UserStore {
  private registry = new KeyedLock();

  constructor(
    private readonly paths: Paths,
    private readonly logger: Logger,
    private readonly config: Config,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async init(): Promise<void> {
    await fs.mkdir(this.paths.dataDir(), { recursive: true, mode: 0o700 });
    await fs.mkdir(this.paths.systemDir(), { recursive: true, mode: 0o700 });
    await this.rebuildIndexIfNeeded();
  }

  async ensureInitialized(): Promise<void> {
    await this.init();
  }

  async get(userId: string): Promise<UserRecord | null> {
    if (!isCanonicalUuid(userId)) return null;
    const raw = await readFileOrNull(this.paths.userFile(userId));
    if (raw === null) return null;
    try {
      return parseUserRecord(JSON.parse(raw));
    } catch (error) {
      this.logger.warn('unreadable user record', { userId, err: error });
      return null;
    }
  }

  async require(userId: string): Promise<UserRecord> {
    const user = await this.get(userId);
    if (!user) throw new AppError('UNAUTHENTICATED', 'Not signed in');
    return user;
  }

  async list(): Promise<UserRecord[]> {
    const users: UserRecord[] = [];
    for (const dirent of await listDirEntries(this.paths.dataDir())) {
      if (!dirent.isDirectory() || !isCanonicalUuid(dirent.name)) continue;
      const user = await this.get(dirent.name);
      if (user) users.push(user);
    }
    return users.sort((a, b) => a.username.localeCompare(b.username));
  }

  async findByUsername(username: string): Promise<UserRecord | null> {
    const index = await this.readIndex();
    const userId = index.users[username.toLowerCase()];
    if (!userId) return null;
    return this.get(userId);
  }

  async create(input: {
    username: string;
    password: string;
    role?: Role;
    id?: string;
    adoptExistingDirectory?: boolean;
  }): Promise<UserRecord> {
    validateUsername(input.username);
    validatePassword(input.password);
    return this.registry.run('registry', async () => {
      const index = await this.readIndex();
      if (index.users[input.username.toLowerCase()]) {
        throw new AppError('CONFLICT', 'That username is already taken');
      }
      const id = input.id ?? newUuid();
      if (!isCanonicalUuid(id)) throw new Error('invalid user id');
      const existingFile = await readFileOrNull(this.paths.userFile(id));
      if (existingFile !== null)
        throw new AppError('CONFLICT', 'A user with that id already exists');
      if (input.adoptExistingDirectory) {
        const hasContent = await fs
          .stat(path.join(this.paths.userDir(id), 'chats'))
          .then(() => true)
          .catch(() => false);
        if (hasContent)
          this.logger.info('adopting existing local data for new user', { userId: id });
      }
      const timestamp = this.now().toISOString();
      const record: UserRecord = {
        id,
        username: input.username,
        role: input.role ?? 'user',
        status: 'active',
        passwordHash: await hashPassword(input.password),
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      await writeJsonAtomic(this.paths.userFile(id), record);
      index.users[input.username.toLowerCase()] = id;
      await this.writeIndex(index);
      return record;
    });
  }

  async update(
    userId: string,
    patch: { role?: Role; status?: UserStatus; username?: string },
  ): Promise<UserRecord> {
    return this.registry.run('registry', async () => {
      const user = await this.get(userId);
      if (!user) throw notFound('User');
      const next: UserRecord = { ...user, updatedAt: this.now().toISOString() };
      const index = await this.readIndex();
      if (patch.username && patch.username.toLowerCase() !== user.username.toLowerCase()) {
        validateUsername(patch.username);
        if (index.users[patch.username.toLowerCase()]) {
          throw new AppError('CONFLICT', 'That username is already taken');
        }
        delete index.users[user.username.toLowerCase()];
        index.users[patch.username.toLowerCase()] = userId;
        next.username = patch.username;
      }
      if (patch.role) next.role = patch.role;
      if (patch.status) next.status = patch.status;
      await writeJsonAtomic(this.paths.userFile(userId), next);
      await this.writeIndex(index);
      return next;
    });
  }

  async setPassword(userId: string, password: string): Promise<void> {
    validatePassword(password);
    await this.registry.run('registry', async () => {
      const user = await this.get(userId);
      if (!user) throw notFound('User');
      const passwordHash = await hashPassword(password);
      await writeJsonAtomic(this.paths.userFile(userId), {
        ...user,
        passwordHash,
        updatedAt: this.now().toISOString(),
      });
    });
  }

  async delete(userId: string): Promise<void> {
    await this.registry.run('registry', async () => {
      const user = await this.get(userId);
      if (!user) throw notFound('User');
      const index = await this.readIndex();
      delete index.users[user.username.toLowerCase()];
      await this.writeIndex(index);
      await fs.rm(this.paths.userDir(userId), { recursive: true, force: true });
    });
  }

  async verifyPassword(user: UserRecord, password: string): Promise<boolean> {
    try {
      return await argonVerify(user.passwordHash, password);
    } catch {
      return false;
    }
  }

  async countActiveAdmins(): Promise<number> {
    const users = await this.list();
    return users.filter((user) => user.role === 'admin' && user.status === 'active').length;
  }

  async rebuildIndex(): Promise<void> {
    const index: UsersIndex = { version: 1, users: {} };
    for (const dirent of await listDirEntries(this.paths.dataDir())) {
      if (!dirent.isDirectory() || !isCanonicalUuid(dirent.name)) continue;
      const raw = await readFileOrNull(this.paths.userFile(dirent.name));
      if (raw === null) continue;
      try {
        const user = parseUserRecord(JSON.parse(raw));
        const key = user.username.toLowerCase();
        if (index.users[key] && index.users[key] !== user.id) {
          this.logger.warn('duplicate username while rebuilding user index', { key });
          continue;
        }
        index.users[key] = user.id;
      } catch (error) {
        this.logger.warn('skipping unreadable user record during index rebuild', { err: error });
      }
    }
    await this.writeIndex(index);
  }

  private async rebuildIndexIfNeeded(): Promise<void> {
    const raw = await readFileOrNull(this.paths.usersIndexFile());
    if (raw !== null) {
      try {
        const parsed = JSON.parse(raw) as UsersIndex;
        if (parsed.version === 1 && parsed.users && typeof parsed.users === 'object') return;
      } catch {
        this.logger.warn('user index is unparseable; rebuilding');
      }
    }
    await this.rebuildIndex();
  }

  private async readIndex(): Promise<UsersIndex> {
    const raw = await readFileOrNull(this.paths.usersIndexFile());
    if (raw !== null) {
      try {
        const parsed = JSON.parse(raw) as UsersIndex;
        if (parsed.version === 1 && parsed.users && typeof parsed.users === 'object') return parsed;
      } catch {
        this.logger.warn('user index is unparseable; rebuilding');
      }
    }
    await this.rebuildIndex();
    const rebuilt = await readFileOrNull(this.paths.usersIndexFile());
    return rebuilt === null ? { version: 1, users: {} } : (JSON.parse(rebuilt) as UsersIndex);
  }

  private async writeIndex(index: UsersIndex): Promise<void> {
    await writeJsonAtomic(this.paths.usersIndexFile(), index);
  }
}

export function parseUserRecord(value: unknown): UserRecord {
  if (typeof value !== 'object' || value === null) throw new Error('user record must be an object');
  const record = value as Record<string, unknown>;
  if (typeof record['id'] !== 'string' || !isCanonicalUuid(record['id'])) {
    throw new Error('invalid user id');
  }
  if (typeof record['username'] !== 'string') throw new Error('invalid username');
  if (record['role'] !== 'user' && record['role'] !== 'admin') throw new Error('invalid role');
  if (record['status'] !== 'active' && record['status'] !== 'disabled') {
    throw new Error('invalid status');
  }
  if (typeof record['passwordHash'] !== 'string') throw new Error('invalid password hash');
  return record as unknown as UserRecord;
}
