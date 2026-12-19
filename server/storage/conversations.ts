import fs from 'node:fs/promises';
import type { ConversationSummaryDto } from '../../shared/api.js';
import { isCanonicalUuid } from '../config.js';
import type { Logger } from '../logger.js';
import { AppError, notFound } from '../errors.js';
import { atomicWriteFile, pathExists, readFileOrNull } from './fsAtomic.js';
import { KeyedLock } from './locks.js';
import {
  autoTitle,
  documentToMessages,
  messageCount,
  newConversationDocument,
  normalizeTitle,
  parseConversation,
  serializeConversation,
  type ConversationBlock,
  type ConversationDocument,
  type ConversationMessage,
} from './markdown.js';
import { newUuid, type Paths } from './paths.js';
import type { ChatIndex, ChatIndexEntry } from './chatIndex.js';

export interface LoadedConversation {
  id: string;
  document: ConversationDocument;
  messages: ConversationMessage[];
}

export class ConversationStore {
  private locks = new KeyedLock();

  constructor(
    private readonly paths: Paths,
    private readonly index: ChatIndex,
    private readonly logger: Logger,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private key(userId: string, conversationId: string): string {
    return `${userId}/${conversationId}`;
  }

  async list(userId: string): Promise<ConversationSummaryDto[]> {
    const entries = await this.index.list(userId);
    return entries.map((entry) => toSummary(entry));
  }

  async listIds(userId: string): Promise<string[]> {
    return (await this.index.list(userId)).map((entry) => entry.id);
  }

  async getSummary(userId: string, conversationId: string): Promise<ChatIndexEntry> {
    const entries = await this.index.list(userId);
    const entry = entries.find((candidate) => candidate.id === conversationId);
    if (!entry) throw notFound('Conversation');
    return entry;
  }

  async create(userId: string, title?: string): Promise<ConversationSummaryDto> {
    const id = newUuid();
    const document = newConversationDocument(title ?? 'New conversation', this.now());
    await this.write(userId, id, document);
    const entry = entryFor(id, document);
    await this.index.upsert(userId, entry);
    return toSummary(entry);
  }

  async read(userId: string, conversationId: string): Promise<LoadedConversation> {
    const raw = await readFileOrNull(this.paths.conversationFile(userId, conversationId));
    if (raw === null) throw notFound('Conversation');
    const outcome = parseConversation(raw);
    if (!outcome.ok) {
      throw new AppError('CONVERSATION_MALFORMED', 'Conversation file is malformed', {
        reason: outcome.reason,
        line: outcome.line,
      });
    }
    return {
      id: conversationId,
      document: outcome.document,
      messages: documentToMessages(outcome.document),
    };
  }

  /** Reads a conversation even when malformed; returns null document for malformed files. */
  async readTolerant(
    userId: string,
    conversationId: string,
  ): Promise<{ document: ConversationDocument | null; malformed: boolean }> {
    const raw = await readFileOrNull(this.paths.conversationFile(userId, conversationId));
    if (raw === null) throw notFound('Conversation');
    const outcome = parseConversation(raw);
    if (!outcome.ok) return { document: null, malformed: true };
    return { document: outcome.document, malformed: false };
  }

  async rename(
    userId: string,
    conversationId: string,
    title: string,
  ): Promise<ConversationSummaryDto> {
    const document = await this.update(userId, conversationId, (current) => {
      current.meta.title = normalizeTitle(title);
    });
    return toSummary(entryFor(conversationId, document));
  }

  async appendBlocks(
    userId: string,
    conversationId: string,
    blocks: ConversationBlock[],
    options: { title?: string } = {},
  ): Promise<ConversationSummaryDto> {
    const document = await this.update(userId, conversationId, (current) => {
      const existing = new Set(current.blocks.map((block) => block.id));
      for (const block of blocks) {
        if (existing.has(block.id) && block.type !== 'reasoning') {
          throw new Error(`block ${block.id} already exists`);
        }
        current.blocks.push(block);
      }
      if (options.title) current.meta.title = normalizeTitle(options.title);
    });
    return toSummary(entryFor(conversationId, document));
  }

  async hasBlock(userId: string, conversationId: string, blockId: string): Promise<boolean> {
    const document = await this.read(userId, conversationId);
    return document.document.blocks.some((block) => block.id === blockId);
  }

  /** Applies a mutation under the conversation lock and persists atomically. */
  async update(
    userId: string,
    conversationId: string,
    mutate: (document: ConversationDocument) => void | Promise<void>,
    afterPersist?: () => Promise<void>,
  ): Promise<ConversationDocument> {
    return this.locks.run(this.key(userId, conversationId), async () => {
      const { document } = await this.read(userId, conversationId);
      await mutate(document);
      document.meta.updatedAt = this.now().toISOString();
      await this.write(userId, conversationId, document);
      await this.index.upsert(userId, entryFor(conversationId, document));
      if (afterPersist) await afterPersist();
      return document;
    });
  }

  /** Deletes canonical Markdown first, then removes the index entry. */
  async delete(userId: string, conversationId: string): Promise<void> {
    await this.locks.run(this.key(userId, conversationId), async () => {
      const file = this.paths.conversationFile(userId, conversationId);
      if (!(await pathExists(file))) throw notFound('Conversation');
      await fs.rm(file, { force: true });
      await this.index.remove(userId, conversationId);
    });
  }

  /** Removes a conversation file without requiring an index lookup (used by user deletion). */
  async deleteAllForUser(userId: string): Promise<void> {
    await fs.rm(this.paths.chatsDir(userId), { recursive: true, force: true });
    await this.index.removeUser(userId);
  }

  async autoTitleFor(
    userId: string,
    conversationId: string,
    firstUserMessage: string,
  ): Promise<string | null> {
    const { document } = await this.read(userId, conversationId);
    if (document.meta.title !== 'New conversation') return null;
    const title = autoTitle(firstUserMessage);
    return title === document.meta.title ? null : title;
  }

  private async write(
    userId: string,
    conversationId: string,
    document: ConversationDocument,
  ): Promise<void> {
    if (!isCanonicalUuid(conversationId)) throw new Error('invalid conversation id');
    await atomicWriteFile(
      this.paths.conversationFile(userId, conversationId),
      serializeConversation(document),
    );
  }
}

export function entryFor(conversationId: string, document: ConversationDocument): ChatIndexEntry {
  return {
    id: conversationId,
    title: document.meta.title,
    createdAt: document.meta.createdAt,
    updatedAt: document.meta.updatedAt,
    messageCount: messageCount(document),
    malformed: false,
  };
}

export function toSummary(entry: ChatIndexEntry): ConversationSummaryDto {
  return {
    id: entry.id,
    title: entry.title,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
    messageCount: entry.messageCount,
    malformed: entry.malformed,
  };
}
