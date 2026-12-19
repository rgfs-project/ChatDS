import fs from 'node:fs/promises';
import path from 'node:path';
import { isCanonicalUuid } from '../config.js';
import type { Logger } from '../logger.js';
import {
  atomicWriteFile,
  listDirEntries,
  pathExists,
  readFileOrNull,
  writeJsonAtomic,
} from './fsAtomic.js';
import { KeyedLock } from './locks.js';
import { messageCount, parseConversation } from './markdown.js';
import type { Paths } from './paths.js';

export interface ChatIndexEntry {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  malformed: boolean;
}

interface IndexDocument {
  version: 1;
  generatedAt: string;
  entries: ChatIndexEntry[];
}

/**
 * Derived conversation index.
 *
 * The Markdown files are canonical. This index only makes listing cheap: it is
 * rebuilt from Markdown whenever it is missing, unparseable, marked dirty, or
 * after a crash. Deleting it loses nothing (INV-11).
 */
export class ChatIndex {
  private locks = new KeyedLock();

  constructor(
    private readonly paths: Paths,
    private readonly logger: Logger,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async list(userId: string): Promise<ChatIndexEntry[]> {
    const entries = await this.loadUnlocked(userId);
    return [...entries].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async rebuild(userId: string): Promise<ChatIndexEntry[]> {
    return this.locks.run(userId, () => this.rebuildUnlocked(userId));
  }

  async rebuildAll(userIds: string[]): Promise<number> {
    let count = 0;
    for (const userId of userIds) {
      count += (await this.rebuild(userId)).length;
    }
    return count;
  }

  async upsert(userId: string, entry: ChatIndexEntry): Promise<void> {
    await this.locks.run(userId, async () => {
      const entries = await this.loadUnlocked(userId);
      const next = entries.filter((candidate) => candidate.id !== entry.id);
      next.push(entry);
      await this.writeUnlocked(userId, next);
    });
  }

  async remove(userId: string, conversationId: string): Promise<void> {
    await this.locks.run(userId, async () => {
      const entries = await this.loadUnlocked(userId);
      const next = entries.filter((candidate) => candidate.id !== conversationId);
      if (next.length !== entries.length) await this.writeUnlocked(userId, next);
    });
  }

  async removeUser(userId: string): Promise<void> {
    await this.locks.run(userId, async () => {
      await fs.rm(this.paths.indexDir(userId), { recursive: true, force: true });
    });
  }

  private async loadUnlocked(userId: string): Promise<ChatIndexEntry[]> {
    const dirty = await pathExists(this.paths.indexDirtyFile(userId));
    if (!dirty) {
      const raw = await readFileOrNull(this.paths.indexFile(userId));
      if (raw !== null) {
        try {
          const parsed = JSON.parse(raw) as IndexDocument;
          if (parsed.version === 1 && Array.isArray(parsed.entries)) {
            return parsed.entries.filter((entry) => isCanonicalUuid(entry.id));
          }
        } catch {
          this.logger.warn('conversation index is unparseable; rebuilding', { userId });
        }
      }
    }
    return this.rebuildUnlocked(userId);
  }

  private async rebuildUnlocked(userId: string): Promise<ChatIndexEntry[]> {
    const dir = this.paths.chatsDir(userId);
    const entries: ChatIndexEntry[] = [];
    for (const dirent of await listDirEntries(dir)) {
      if (!dirent.isFile() || !dirent.name.endsWith('.md')) continue;
      const id = dirent.name.slice(0, -'.md'.length);
      if (!isCanonicalUuid(id)) {
        this.logger.warn('ignoring non-conversation file in chats directory', { userId });
        continue;
      }
      const fullPath = path.join(dir, dirent.name);
      try {
        const raw = await fs.readFile(fullPath, 'utf8');
        const outcome = parseConversation(raw);
        if (outcome.ok) {
          entries.push({
            id,
            title: outcome.document.meta.title,
            createdAt: outcome.document.meta.createdAt,
            updatedAt: outcome.document.meta.updatedAt,
            messageCount: messageCount(outcome.document),
            malformed: false,
          });
        } else {
          const stat = await fs.stat(fullPath);
          entries.push({
            id,
            title: salvageTitle(raw) ?? 'Corrupted conversation',
            createdAt: stat.birthtime.toISOString(),
            updatedAt: stat.mtime.toISOString(),
            messageCount: 0,
            malformed: true,
          });
        }
      } catch (error) {
        this.logger.warn('failed to index conversation file', { userId, err: error });
      }
    }
    await this.writeUnlocked(userId, entries);
    this.logger.info('rebuilt conversation index', { userId, conversations: entries.length });
    return entries;
  }

  private async writeUnlocked(userId: string, entries: ChatIndexEntry[]): Promise<void> {
    const document: IndexDocument = {
      version: 1,
      generatedAt: this.now().toISOString(),
      entries,
    };
    const dirtyFile = this.paths.indexDirtyFile(userId);
    await atomicWriteFile(dirtyFile, 'rebuild pending\n');
    await writeJsonAtomic(this.paths.indexFile(userId), document);
    await fs.rm(dirtyFile, { force: true });
  }
}

function salvageTitle(raw: string): string | null {
  const match = /^title:[ \t]+("(?:[^"\\]|\\.)*")/m.exec(raw);
  if (!match) return null;
  try {
    const parsed: unknown = JSON.parse(match[1] as string);
    return typeof parsed === 'string' && parsed.length > 0 ? parsed.slice(0, 200) : null;
  } catch {
    return null;
  }
}
