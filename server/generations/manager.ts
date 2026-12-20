import fs from 'node:fs/promises';
import path from 'node:path';
import type { Response } from 'express';
import type {
  ErrorCode,
  GenerationSnapshotDto,
  GenerationState,
  GenerationStreamEvent,
  MessageStatus,
  StartGenerationDto,
  ToolActivityDto,
} from '../../shared/api.js';
import { LIMITS } from '../../shared/api.js';
import { AppError, isAppError } from '../errors.js';
import type { Logger } from '../logger.js';
import type { Config } from '../config.js';
import { ProviderCancelledError } from '../providers/client.js';
import type { ChatMessage, ModelInfo } from '../providers/client.js';
import { buildToolbox } from '../tools/index.js';
import type { Toolbox } from '../tools/types.js';
import type { ProviderRecord, ProviderRegistry } from '../providers/registry.js';
import type { AttachmentStore } from '../storage/attachments.js';
import type { ConversationStore } from '../storage/conversations.js';
import type { ChatIndex } from '../storage/chatIndex.js';
import { atomicWriteFile, listDirEntries, readFileOrNull } from '../storage/fsAtomic.js';
import { KeyedLock } from '../storage/locks.js';
import { autoTitle, type ConversationBlock } from '../storage/markdown.js';
import type { Paths } from '../storage/paths.js';
import { newUuid } from '../storage/paths.js';
import type { SettingsStore } from '../storage/settings.js';
import { assemblePrompt } from './prompt.js';

const TERMINAL_STATES: readonly GenerationState[] = [
  'completed',
  'cancelled',
  'failed',
  'timed_out',
  'interrupted',
];

const MAX_RETAINED_GENERATIONS = 500;
const HEARTBEAT_MS = 15_000;

export function isTerminalState(state: GenerationState): boolean {
  return TERMINAL_STATES.includes(state);
}

export function statusFor(state: GenerationState): MessageStatus | null {
  switch (state) {
    case 'completed':
      return 'complete';
    case 'cancelled':
      return 'cancelled';
    case 'failed':
      return 'failed';
    case 'timed_out':
      return 'timed_out';
    case 'interrupted':
      return 'interrupted';
    default:
      return null;
  }
}

interface Subscriber {
  send(eventId: number, event: GenerationStreamEvent): void;
  heartbeat(): void;
  close(): void;
}

interface GenerationRecord {
  id: string;
  ownerId: string;
  conversationId: string;
  userMessageId: string;
  assistantMessageId: string;
  providerId: string;
  modelId: string;
  state: GenerationState;
  content: string;
  reasoning: string;
  activities: ToolActivityDto[];
  error: { code: ErrorCode; message: string } | null;
  startedAt: string;
  finishedAt: string | null;
  seq: number;
  events: Array<{ id: number; event: GenerationStreamEvent }>;
  subscribers: Set<Subscriber>;
  abort: AbortController;
  finalized: boolean;
  checkpointTimer: NodeJS.Timeout | null;
  lastCheckpointAt: number;
  persisted: boolean;
}

interface CheckpointFile {
  version: 1;
  id: string;
  ownerId: string;
  conversationId: string;
  userMessageId: string;
  assistantMessageId: string;
  providerId: string;
  modelId: string;
  state: GenerationState;
  content: string;
  reasoning: string;
  activities?: ToolActivityDto[];
  error: { code: ErrorCode; message: string } | null;
  startedAt: string;
  finishedAt: string | null;
  lastEventId: number;
}

interface AssistantWrite {
  ownerId: string;
  conversationId: string;
  assistantMessageId: string;
  reasoning: string;
  content: string;
  activities: ToolActivityDto[];
  state: GenerationState;
  providerId: string;
  modelId: string;
}

export interface GenerationDeps {
  config: Config;
  paths: Paths;
  logger: Logger;
  conversations: ConversationStore;
  attachments: AttachmentStore;
  providers: ProviderRegistry;
  settings: SettingsStore;
  chatIndex: ChatIndex;
  now?: () => Date;
}

export interface StartGenerationInput {
  userId: string;
  conversationId: string;
  providerId: string;
  modelId: string;
  content: string;
  attachmentIds: string[];
  includeHiddenModels: boolean;
}

export interface RegenerateInput {
  userId: string;
  conversationId: string;
  providerId: string;
  modelId: string;
  includeHiddenModels: boolean;
}

export interface EditLastInput extends RegenerateInput {
  content: string;
}

/**
 * Server-owned generation lifecycle.
 *
 * One guarded transition function moves a generation from pending to exactly
 * one terminal state. Closing an SSE connection only detaches an observer; the
 * generation keeps running. The canonical assistant message is written exactly
 * once, at the terminal transition.
 */
export class GenerationManager {
  private records = new Map<string, GenerationRecord>();
  private activeByConversation = new Map<string, string>();
  private startLocks = new KeyedLock();
  private sseByUser = new Map<string, number>();
  private sseTotal = 0;
  private now: () => Date;

  constructor(private readonly deps: GenerationDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  private timestamp(): string {
    return this.now().toISOString();
  }

  activeForConversation(userId: string, conversationId: string): string | null {
    const id = this.activeByConversation.get(conversationId);
    if (!id) return null;
    const record = this.records.get(id);
    if (!record || record.ownerId !== userId || isTerminalState(record.state)) return null;
    return id;
  }

  snapshotOf(record: GenerationRecord): GenerationSnapshotDto {
    return {
      id: record.id,
      conversationId: record.conversationId,
      userMessageId: record.userMessageId,
      assistantMessageId: record.assistantMessageId,
      state: record.state,
      content: record.content,
      reasoning: record.reasoning,
      tools: record.activities,
      status: statusFor(record.state),
      error: record.error,
      startedAt: record.startedAt,
      finishedAt: record.finishedAt,
    };
  }

  private require(userId: string, generationId: string): GenerationRecord {
    const record = this.records.get(generationId);
    if (!record || record.ownerId !== userId) {
      throw new AppError('GENERATION_NOT_FOUND', 'Generation not found');
    }
    return record;
  }

  /**
   * Starting a generation is a read-check-write cycle on one conversation: the
   * active-generation guard, the user block, and the record registration must
   * not interleave with another start on the same conversation, or two replies
   * would be admitted at once (INV-13).
   */
  async start(input: StartGenerationInput): Promise<StartGenerationDto> {
    return this.startLocks.run(input.conversationId, () => this.startLocked(input));
  }

  private async startLocked(input: StartGenerationInput): Promise<StartGenerationDto> {
    const { userId, conversationId } = input;
    if (input.content.length === 0 || input.content.length > LIMITS.messageMax) {
      throw new AppError('VALIDATION', 'Message must be between 1 and 200000 characters');
    }
    const conversation = await this.deps.conversations.read(userId, conversationId);
    const { provider, model } = await this.admit(input);
    const limits = await this.deps.settings.attachmentLimits(this.deps.config);
    if (input.attachmentIds.length > limits.maxPerMessage) {
      throw new AppError(
        'VALIDATION',
        `At most ${limits.maxPerMessage} attachments can be sent with one message`,
      );
    }
    const attachments = [];
    for (const attachmentId of input.attachmentIds) {
      const meta = await this.deps.attachments.get(userId, attachmentId);
      if (meta.conversationId !== null) {
        throw new AppError('CONFLICT', 'That attachment is already linked to a message');
      }
      attachments.push(meta);
    }
    if (!provider.capabilities.vision && attachments.some((meta) => meta.kind === 'image')) {
      throw new AppError(
        'MODEL_CAPABILITY_UNSUPPORTED',
        'The selected model does not support images',
      );
    }

    const generationId = newUuid();
    const userMessageId = newUuid();
    const assistantMessageId = newUuid();

    // Prompt preflight: the newest message must fit the context budget before we
    // persist anything or call the provider (contracts §4).
    {
      await this.preflight({
        userId,
        provider,
        model,
        maxInlinedTextBytes: limits.maxInlinedTextBytes,
        messages: [
          ...conversation.messages,
          {
            id: userMessageId,
            role: 'user',
            content: input.content,
            reasoning: null,
            status: null,
            provider: null,
            model: null,
            attachments: [...input.attachmentIds],
            tools: [],
          },
        ],
      });
    }

    await this.deps.conversations.update(
      userId,
      conversationId,
      (document) => {
        const block: ConversationBlock = {
          type: 'user',
          id: userMessageId,
          content: input.content,
        };
        if (input.attachmentIds.length > 0) block.attachments = [...input.attachmentIds];
        document.blocks.push(block);
      },
      async () => {
        if (input.attachmentIds.length > 0) {
          await this.deps.attachments.link(
            userId,
            input.attachmentIds,
            conversationId,
            userMessageId,
          );
        }
      },
    );

    return this.begin({
      id: generationId,
      ownerId: userId,
      conversationId,
      userMessageId,
      assistantMessageId,
      providerId: input.providerId,
      modelId: input.modelId,
    });
  }

  /** The guards every start shares: one reply per conversation, one budget per user. */
  private async admit(input: RegenerateInput): Promise<{
    provider: ProviderRecord;
    model: ModelInfo;
  }> {
    if (this.activeForConversation(input.userId, input.conversationId) !== null) {
      throw new AppError('GENERATION_IN_PROGRESS', 'A reply is already being generated');
    }
    const activeForUser = [...this.records.values()].filter(
      (record) => record.ownerId === input.userId && !isTerminalState(record.state),
    ).length;
    if (activeForUser >= this.deps.config.maxConcurrentGenerationsPerUser) {
      throw new AppError('RATE_LIMITED', 'Too many concurrent generations');
    }
    return this.deps.providers.resolveModel(input.providerId, input.modelId, {
      includeHidden: input.includeHiddenModels,
    });
  }

  /** Prompt assembly, run before anything is written so a refusal changes nothing. */
  private async preflight(options: {
    userId: string;
    provider: ProviderRecord;
    model: ModelInfo;
    maxInlinedTextBytes: number;
    messages: Awaited<ReturnType<ConversationStore['read']>>['messages'];
  }): Promise<void> {
    await assemblePrompt({
      ownerId: options.userId,
      messages: options.messages,
      contextTokens:
        options.model.contextTokens ??
        options.provider.contextTokens ??
        this.deps.config.defaultContextTokens,
      maxOutputTokens: this.deps.config.maxOutputTokens,
      vision: options.provider.capabilities.vision,
      attachments: this.deps.attachments,
      maxInlinedTextBytes: options.maxInlinedTextBytes,
      logger: this.deps.logger,
    });
  }

  private begin(
    fields: Pick<
      GenerationRecord,
      | 'id'
      | 'ownerId'
      | 'conversationId'
      | 'userMessageId'
      | 'assistantMessageId'
      | 'providerId'
      | 'modelId'
    >,
  ): StartGenerationDto {
    const record: GenerationRecord = {
      ...fields,
      state: 'pending',
      content: '',
      reasoning: '',
      activities: [],
      error: null,
      startedAt: this.timestamp(),
      finishedAt: null,
      seq: 0,
      events: [],
      subscribers: new Set(),
      abort: new AbortController(),
      finalized: false,
      checkpointTimer: null,
      lastCheckpointAt: 0,
      persisted: false,
    };
    this.records.set(record.id, record);
    this.activeByConversation.set(record.conversationId, record.id);
    this.trimRetained();

    void this.run(record);

    return {
      generationId: record.id,
      userMessageId: record.userMessageId,
      assistantMessageId: record.assistantMessageId,
    };
  }

  /**
   * Regenerating and editing both rewind the canonical Markdown to the last user
   * block before a new reply begins, so a conversation never holds two answers to
   * one question. The rewind runs under the same per-conversation start lock as a
   * normal send, which keeps it from interleaving with another start (INV-13).
   */
  async regenerate(input: RegenerateInput): Promise<StartGenerationDto> {
    return this.startLocks.run(input.conversationId, () => this.startRewound(input, null));
  }

  async editLast(input: EditLastInput): Promise<StartGenerationDto> {
    return this.startLocks.run(input.conversationId, () => this.startRewound(input, input.content));
  }

  private async startRewound(
    input: RegenerateInput,
    replacement: string | null,
  ): Promise<StartGenerationDto> {
    const { userId, conversationId } = input;
    const { provider, model } = await this.admit(input);
    const conversation = await this.deps.conversations.read(userId, conversationId);
    const lastUser = conversation.messages.findLastIndex((message) => message.role === 'user');
    if (lastUser < 0) {
      throw new AppError('CONFLICT', 'There is no message to change');
    }
    const kept = conversation.messages.slice(0, lastUser + 1);
    const userMessage = kept[kept.length - 1]!;
    const promptMessages =
      replacement === null
        ? kept
        : [...kept.slice(0, -1), { ...userMessage, content: replacement }];

    const limits = await this.deps.settings.attachmentLimits(this.deps.config);
    await this.preflight({
      userId,
      provider,
      model,
      maxInlinedTextBytes: limits.maxInlinedTextBytes,
      messages: promptMessages,
    });

    await this.deps.conversations.update(userId, conversationId, (document) => {
      const index = document.blocks.findLastIndex((block) => block.type === 'user');
      if (index < 0) {
        throw new AppError('CONFLICT', 'There is no message to change');
      }
      document.blocks = document.blocks.slice(0, index + 1);
      const block = document.blocks[index];
      if (block && replacement !== null) block.content = replacement;
    });

    return this.begin({
      id: newUuid(),
      ownerId: userId,
      conversationId,
      userMessageId: userMessage.id,
      assistantMessageId: newUuid(),
      providerId: input.providerId,
      modelId: input.modelId,
    });
  }

  /**
   * The history is read here rather than carried in from the start: by the time
   * this runs the user block (or the edited prompt) is already durable, so the
   * prompt and the store cannot disagree. A second start on the conversation is
   * refused while this record is live (INV-13), so nothing can slip in between.
   */
  private async run(record: GenerationRecord): Promise<void> {
    try {
      const limits = await this.deps.settings.attachmentLimits(this.deps.config);
      const fresh = await this.deps.conversations.read(record.ownerId, record.conversationId);
      const { provider, model } = await this.deps.providers.resolveModel(
        record.providerId,
        record.modelId,
        { includeHidden: true },
      );
      const contextTokens =
        model.contextTokens ?? provider.contextTokens ?? this.deps.config.defaultContextTokens;
      const assembled = await assemblePrompt({
        ownerId: record.ownerId,
        messages: fresh.messages,
        contextTokens,
        maxOutputTokens: this.deps.config.maxOutputTokens,
        vision: provider.capabilities.vision,
        attachments: this.deps.attachments,
        maxInlinedTextBytes: limits.maxInlinedTextBytes,
        logger: this.deps.logger,
      });
      if (record.finalized) return;
      this.setState(record, 'streaming');
      this.startCheckpointTimer(record);
      const client = this.deps.providers.createClient(record.providerId);
      const toolbox = await buildToolbox({
        config: this.deps.config,
        logger: this.deps.logger,
        settings: this.deps.settings,
      });
      await this.streamWithTools(record, client, toolbox, assembled.messages);
      await this.finalize(record, record.abort.signal.aborted ? 'cancelled' : 'completed');
    } catch (error) {
      if (record.finalized) return;
      if (error instanceof ProviderCancelledError || record.abort.signal.aborted) {
        await this.finalize(record, 'cancelled');
        return;
      }
      if (isAppError(error)) {
        await this.finalize(record, error.code === 'PROVIDER_TIMEOUT' ? 'timed_out' : 'failed', {
          code: error.code,
          message: error.message,
        });
        return;
      }
      this.deps.logger.error('generation failed unexpectedly', {
        generationId: record.id,
        err: error,
      });
      await this.finalize(record, 'failed', {
        code: 'INTERNAL',
        message: 'The generation failed',
      });
    }
  }

  /**
   * One reply, which may be several provider calls: the model asks for a tool,
   * the tool runs, and the model is called again with the result until it answers
   * or the round budget is spent. Rounds are bounded so a model that keeps asking
   * cannot hold the conversation open (and the text it already wrote stands).
   */
  private async streamWithTools(
    record: GenerationRecord,
    client: ReturnType<ProviderRegistry['createClient']>,
    toolbox: Toolbox | null,
    messages: ChatMessage[],
  ): Promise<void> {
    const wire = [...messages];
    let rounds = 0;
    for (;;) {
      let roundText = '';
      const result = await client.streamChat({
        model: record.modelId,
        messages: wire,
        tools: toolbox?.specs(),
        maxTokens: this.deps.config.maxOutputTokens,
        signal: record.abort.signal,
        onContent: (delta) => {
          roundText += delta;
          this.appendContent(record, delta);
        },
        onReasoning: (delta) => this.appendReasoning(record, delta),
      });
      if (!toolbox || result.toolCalls.length === 0) return;
      if (rounds >= LIMITS.toolRounds) {
        this.deps.logger.warn('stopping the tool loop at the round budget', {
          generationId: record.id,
          rounds,
        });
        return;
      }
      rounds += 1;
      wire.push({
        role: 'assistant',
        content: roundText.length > 0 ? roundText : null,
        toolCalls: result.toolCalls,
      });
      for (const call of result.toolCalls.slice(0, LIMITS.toolCallsPerRound)) {
        if (record.abort.signal.aborted) return;
        const outcome = await toolbox.run(call.name, call.arguments, {
          userId: record.ownerId,
          conversationId: record.conversationId,
          signal: record.abort.signal,
        });
        this.appendActivity(record, call.name, outcome.label, outcome.status);
        wire.push({ role: 'tool', toolCallId: call.id, content: outcome.result });
      }
    }
  }

  private appendActivity(
    record: GenerationRecord,
    name: string,
    label: string,
    status: ToolActivityDto['status'],
  ): void {
    if (record.finalized) return;
    record.activities.push({ name, label, status });
    this.emit(record, { type: 'tool', generationId: record.id, tool: name, label, status });
  }

  private appendContent(record: GenerationRecord, delta: string): void {
    if (record.finalized) return;
    record.content += delta;
    this.emit(record, { type: 'content', generationId: record.id, delta });
  }

  private appendReasoning(record: GenerationRecord, delta: string): void {
    if (record.finalized) return;
    record.reasoning += delta;
    this.emit(record, { type: 'reasoning', generationId: record.id, delta });
  }

  private setState(record: GenerationRecord, state: GenerationState): void {
    if (record.finalized) return;
    record.state = state;
    this.emit(record, {
      type: 'state',
      generationId: record.id,
      state,
      at: this.timestamp(),
    });
  }

  private emit(record: GenerationRecord, event: GenerationStreamEvent): void {
    record.seq += 1;
    const id = record.seq;
    record.events.push({ id, event });
    const cap = this.deps.config.sseReplayEvents;
    if (record.events.length > cap * 2) record.events = record.events.slice(-cap);
    for (const subscriber of [...record.subscribers]) {
      try {
        subscriber.send(id, event);
      } catch {
        record.subscribers.delete(subscriber);
      }
    }
  }

  private startCheckpointTimer(record: GenerationRecord): void {
    if (record.checkpointTimer) return;
    record.checkpointTimer = setInterval(
      () => {
        void this.writeCheckpoint(record, false);
      },
      Math.max(250, this.deps.config.generationCheckpointMs),
    );
    record.checkpointTimer.unref?.();
  }

  private clearCheckpointTimer(record: GenerationRecord): void {
    if (!record.checkpointTimer) return;
    clearInterval(record.checkpointTimer);
    record.checkpointTimer = null;
  }

  private async writeCheckpoint(record: GenerationRecord, force: boolean): Promise<void> {
    const now = Date.now();
    if (!force && now - record.lastCheckpointAt < this.deps.config.generationCheckpointMs) return;
    record.lastCheckpointAt = now;
    const checkpoint: CheckpointFile = {
      version: 1,
      id: record.id,
      ownerId: record.ownerId,
      conversationId: record.conversationId,
      userMessageId: record.userMessageId,
      assistantMessageId: record.assistantMessageId,
      providerId: record.providerId,
      modelId: record.modelId,
      state: record.state,
      content: record.content,
      reasoning: record.reasoning,
      activities: record.activities,
      error: record.error,
      startedAt: record.startedAt,
      finishedAt: record.finishedAt,
      lastEventId: record.seq,
    };
    try {
      await atomicWriteFile(
        this.deps.paths.generationFile(record.id),
        `${JSON.stringify(checkpoint)}\n`,
      );
    } catch (error) {
      this.deps.logger.warn('failed to write generation checkpoint', {
        generationId: record.id,
        err: error,
      });
    }
  }

  private async finalize(
    record: GenerationRecord,
    state: GenerationState,
    error: { code: ErrorCode; message: string } | null = null,
  ): Promise<GenerationSnapshotDto> {
    if (record.finalized) return this.snapshotOf(record);
    record.finalized = true;
    this.clearCheckpointTimer(record);
    if (!record.abort.signal.aborted) record.abort.abort();

    // Persist first: an observer must never see a terminal state before the
    // canonical assistant message is durable (INV-07, INV-08 ordering).
    await this.persistAssistant({
      ownerId: record.ownerId,
      conversationId: record.conversationId,
      assistantMessageId: record.assistantMessageId,
      reasoning: record.reasoning,
      content: record.content,
      activities: record.activities,
      state,
      providerId: record.providerId,
      modelId: record.modelId,
    });

    record.state = state;
    record.error = error;
    record.finishedAt = this.timestamp();
    if (this.activeByConversation.get(record.conversationId) === record.id) {
      this.activeByConversation.delete(record.conversationId);
    }
    await this.writeCheckpoint(record, true);

    const snapshot = this.snapshotOf(record);
    this.emit(record, { type: 'terminal', generation: snapshot });
    for (const subscriber of [...record.subscribers]) {
      try {
        subscriber.close();
      } catch {
        // Ignore; the connection is already gone.
      }
    }
    record.subscribers.clear();
    this.scheduleEviction(record.id);
    return snapshot;
  }

  /** Writes the assistant block exactly once. Never resurrects a deleted conversation. */
  private async persistAssistant(write: AssistantWrite): Promise<void> {
    try {
      const exists = await this.deps.conversations.hasBlock(
        write.ownerId,
        write.conversationId,
        write.assistantMessageId,
      );
      if (exists) return;
    } catch (error) {
      if (
        isAppError(error) &&
        (error.code === 'NOT_FOUND' || error.code === 'CONVERSATION_MALFORMED')
      ) {
        this.deps.logger.warn('assistant write discarded: conversation missing or malformed', {
          conversationId: write.conversationId,
        });
        return;
      }
      throw error;
    }

    try {
      await this.deps.conversations.update(write.ownerId, write.conversationId, (document) => {
        if (document.blocks.some((block) => block.id === write.assistantMessageId)) return;
        for (const activity of write.activities) {
          document.blocks.push({
            type: 'tool',
            id: newUuid(),
            content: activity.label,
            name: activity.name,
            toolStatus: activity.status,
          });
        }
        if (write.reasoning.trim().length > 0) {
          document.blocks.push({
            type: 'reasoning',
            id: write.assistantMessageId,
            content: write.reasoning,
          });
        }
        document.blocks.push({
          type: 'assistant',
          id: write.assistantMessageId,
          content: write.content,
          status: statusFor(write.state) ?? 'failed',
          provider: write.providerId,
          model: write.modelId,
        });
        if (document.meta.title === 'New conversation') {
          const firstUser = document.blocks.find((block) => block.type === 'user');
          if (firstUser && firstUser.content.trim().length > 0) {
            document.meta.title = autoTitle(firstUser.content);
          }
        }
      });
    } catch (error) {
      if (
        isAppError(error) &&
        (error.code === 'NOT_FOUND' || error.code === 'CONVERSATION_MALFORMED')
      ) {
        this.deps.logger.warn('assistant write discarded: conversation missing or malformed', {
          conversationId: write.conversationId,
        });
        return;
      }
      this.deps.logger.error('failed to persist the assistant message', { err: error });
    }
  }

  async snapshot(userId: string, generationId: string): Promise<GenerationSnapshotDto> {
    return this.snapshotOf(this.require(userId, generationId));
  }

  async cancel(userId: string, generationId: string): Promise<GenerationSnapshotDto> {
    const record = this.require(userId, generationId);
    if (isTerminalState(record.state)) return this.snapshotOf(record);
    if (!record.abort.signal.aborted) record.abort.abort();
    return this.finalize(record, 'cancelled');
  }

  /** Called when a user is disabled, demoted, deleted, or has their password reset. */
  async terminateForUser(userId: string): Promise<number> {
    let terminated = 0;
    for (const record of [...this.records.values()]) {
      if (record.ownerId !== userId) continue;
      if (!isTerminalState(record.state)) {
        if (!record.abort.signal.aborted) record.abort.abort();
        await this.finalize(record, 'cancelled');
        terminated += 1;
      }
      for (const subscriber of [...record.subscribers]) {
        try {
          subscriber.close();
        } catch {
          // Already closed.
        }
      }
      record.subscribers.clear();
      this.records.delete(record.id);
      if (this.activeByConversation.get(record.conversationId) === record.id) {
        this.activeByConversation.delete(record.conversationId);
      }
    }
    return terminated;
  }

  async subscribe(
    userId: string,
    generationId: string,
    lastEventId: number | null,
    response: Response,
  ): Promise<void> {
    const record = this.require(userId, generationId);
    const perUser = this.sseByUser.get(userId) ?? 0;
    if (
      perUser >= this.deps.config.maxSsePerUser ||
      this.sseTotal >= this.deps.config.maxSseGlobal
    ) {
      throw new AppError('RATE_LIMITED', 'Too many concurrent event streams');
    }

    response.status(200);
    response.setHeader('Content-Type', 'text/event-stream');
    response.setHeader('Cache-Control', 'no-cache, no-transform');
    response.setHeader('Connection', 'keep-alive');
    response.setHeader('X-Accel-Buffering', 'no');
    response.flushHeaders?.();

    this.sseTotal += 1;
    this.sseByUser.set(userId, perUser + 1);

    let closed = false;
    let heartbeat: NodeJS.Timeout | null = null;
    const cleanup = (): void => {
      if (closed) return;
      closed = true;
      if (heartbeat) clearInterval(heartbeat);
      this.sseTotal = Math.max(0, this.sseTotal - 1);
      const remaining = (this.sseByUser.get(userId) ?? 1) - 1;
      if (remaining <= 0) this.sseByUser.delete(userId);
      else this.sseByUser.set(userId, remaining);
      record.subscribers.delete(subscriber);
      if (!response.writableEnded) response.end();
    };

    const write = (eventId: number, event: GenerationStreamEvent): void => {
      if (closed || response.writableEnded) return;
      response.write(`id: ${eventId}\n`);
      response.write(`data: ${JSON.stringify(event)}\n\n`);
    };

    const subscriber: Subscriber = {
      send: write,
      heartbeat: () => {
        if (!closed && !response.writableEnded) response.write(': ping\n\n');
      },
      close: cleanup,
    };

    response.on('close', cleanup);
    response.on('error', cleanup);

    const snapshot = this.snapshotOf(record);
    if (lastEventId === null) {
      write(record.seq, { type: 'snapshot', generation: snapshot });
    } else {
      const oldest = record.events.at(0)?.id ?? record.seq + 1;
      if (lastEventId < oldest - 1 || lastEventId > record.seq) {
        write(record.seq, { type: 'resync', generation: snapshot });
      } else {
        for (const entry of record.events) {
          if (entry.id > lastEventId) write(entry.id, entry.event);
        }
      }
    }

    if (isTerminalState(record.state)) {
      write(record.seq, { type: 'terminal', generation: this.snapshotOf(record) });
      cleanup();
      return;
    }

    record.subscribers.add(subscriber);
    heartbeat = setInterval(() => subscriber.heartbeat(), HEARTBEAT_MS);
    heartbeat.unref?.();
  }

  private scheduleEviction(generationId: string): void {
    const timer = setTimeout(() => {
      this.records.delete(generationId);
    }, this.deps.config.generationRetentionMs);
    timer.unref?.();
    this.trimRetained();
  }

  private trimRetained(): void {
    if (this.records.size <= MAX_RETAINED_GENERATIONS) return;
    const terminal = [...this.records.values()]
      .filter((record) => isTerminalState(record.state))
      .sort((a, b) => (a.finishedAt ?? '').localeCompare(b.finishedAt ?? ''));
    for (const record of terminal) {
      if (this.records.size <= MAX_RETAINED_GENERATIONS) break;
      this.records.delete(record.id);
    }
  }

  /**
   * Restart policy: in-flight generations do not survive a restart. Before the
   * server accepts requests, every non-terminal checkpoint becomes one
   * `interrupted` assistant write (idempotent if the Markdown already has it).
   */
  async recoverOnStartup(): Promise<number> {
    const dir = this.deps.paths.generationsDir();
    let recovered = 0;
    for (const dirent of await listDirEntries(dir)) {
      if (!dirent.isFile() || !dirent.name.endsWith('.json')) continue;
      const file = path.join(dir, dirent.name);
      const raw = await readFileOrNull(file);
      if (raw === null) continue;
      let checkpoint: CheckpointFile;
      try {
        checkpoint = JSON.parse(raw) as CheckpointFile;
      } catch {
        this.deps.logger.warn('ignoring an unreadable generation checkpoint');
        continue;
      }
      if (checkpoint.version !== 1 || typeof checkpoint.id !== 'string') continue;
      if (isTerminalState(checkpoint.state)) {
        const finished = Date.parse(checkpoint.finishedAt ?? checkpoint.startedAt);
        if (
          Number.isFinite(finished) &&
          Date.now() - finished > this.deps.config.generationRetentionMs
        ) {
          await fs.rm(file, { force: true }).catch(() => {});
        }
        continue;
      }
      await this.persistAssistant({
        ownerId: checkpoint.ownerId,
        conversationId: checkpoint.conversationId,
        assistantMessageId: checkpoint.assistantMessageId,
        reasoning: checkpoint.reasoning,
        content: checkpoint.content,
        activities: checkpoint.activities ?? [],
        state: 'interrupted',
        providerId: checkpoint.providerId,
        modelId: checkpoint.modelId,
      });
      const updated: CheckpointFile = {
        ...checkpoint,
        state: 'interrupted',
        finishedAt: this.timestamp(),
      };
      await atomicWriteFile(file, `${JSON.stringify(updated)}\n`).catch(() => {});
      recovered += 1;
    }
    if (recovered > 0) {
      this.deps.logger.info('recovered interrupted generations', { recovered });
    }
    return recovered;
  }

  shutdown(): void {
    for (const record of this.records.values()) {
      this.clearCheckpointTimer(record);
      if (!record.abort.signal.aborted) record.abort.abort();
      for (const subscriber of [...record.subscribers]) {
        try {
          subscriber.close();
        } catch {
          // Already closed.
        }
      }
      record.subscribers.clear();
    }
    this.records.clear();
    this.activeByConversation.clear();
  }
}
