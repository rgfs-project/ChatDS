import type { ChatMessage, ContentPart } from '../providers/client.js';
import type { ConversationMessage } from '../storage/markdown.js';
import type { AttachmentStore } from '../storage/attachments.js';
import type { Logger } from '../logger.js';
import { AppError } from '../errors.js';

export interface PromptOptions {
  ownerId: string;
  messages: ConversationMessage[];
  contextTokens: number;
  maxOutputTokens: number;
  vision: boolean;
  attachments: AttachmentStore;
  maxInlinedTextBytes: number;
  logger: Logger;
  estimateTokens?: (text: string) => number;
}

export interface AssembledPrompt {
  messages: ChatMessage[];
  droppedMessages: number;
  estimatedTokens: number;
  budget: number;
}

/**
 * Conservative token estimate: at least one token per three UTF-8 bytes.
 * Images are estimated at 1024 tokens each; both are documented in ARCHITECTURE.md.
 */
export const IMAGE_TOKEN_ESTIMATE = 1024;

export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(Buffer.byteLength(text, 'utf8') / 3));
}

interface Entry {
  role: 'user' | 'assistant';
  parts: ContentPart[];
  tokens: number;
}

async function expandMessage(
  message: ConversationMessage,
  options: PromptOptions,
  countTokens: (text: string) => number,
): Promise<Entry> {
  const parts: ContentPart[] = [];
  let tokens = 0;
  if (message.content.length > 0) {
    parts.push({ type: 'text', text: message.content });
    tokens += countTokens(message.content);
  }

  for (const attachmentId of message.attachments) {
    const meta = await options.attachments.tryGet(options.ownerId, attachmentId);
    if (!meta) {
      options.logger.warn('skipping a missing attachment during prompt assembly', { attachmentId });
      continue;
    }
    if (meta.kind === 'text') {
      const text = await options.attachments.readTextForPrompt(
        options.ownerId,
        attachmentId,
        options.maxInlinedTextBytes,
      );
      const block = `File: ${meta.filename}\n\`\`\`\n${text}\n\`\`\``;
      parts.push({ type: 'text', text: block });
      tokens += countTokens(block);
      continue;
    }
    if (!options.vision) {
      throw new AppError(
        'MODEL_CAPABILITY_UNSUPPORTED',
        'The selected model does not support images',
      );
    }
    const data = await options.attachments.readBase64(options.ownerId, attachmentId);
    parts.push({ type: 'image', mediaType: data.mediaType, dataBase64: data.data });
    tokens += IMAGE_TOKEN_ESTIMATE;
  }

  return { role: message.role === 'assistant' ? 'assistant' : 'user', parts, tokens };
}

/**
 * Assembles the provider prompt from canonical storage only.
 *
 * System messages are always included. The newest user message is never
 * dropped. Older messages are added newest-first while the budget allows;
 * dropping happens in whole messages, including their attachments.
 */
export async function assemblePrompt(options: PromptOptions): Promise<AssembledPrompt> {
  const countTokens = options.estimateTokens ?? estimateTokens;
  const budget = Math.max(1, options.contextTokens - options.maxOutputTokens);

  const systemTexts = options.messages
    .filter((message) => message.role === 'system')
    .map((message) => message.content);
  const conversation = options.messages.filter((message) => message.role !== 'system');
  const newest = conversation.at(-1);
  if (!newest || newest.role !== 'user') {
    throw new AppError('VALIDATION', 'The latest message must be from the user');
  }

  const entries: Entry[] = [];
  for (const message of conversation) {
    if (message.role === 'assistant' && message.content.length === 0) continue;
    entries.push(await expandMessage(message, options, countTokens));
  }

  const systemTokens = systemTexts.reduce((sum, text) => sum + countTokens(text), 0);
  const newestEntry = entries.at(-1);
  if (!newestEntry) throw new AppError('VALIDATION', 'The latest message must be from the user');

  let total = systemTokens + newestEntry.tokens;
  if (total > budget) {
    throw new AppError('CONTEXT_TOO_LARGE', 'The conversation does not fit in the model context');
  }

  const kept: Entry[] = [newestEntry];
  for (let cursor = entries.length - 2; cursor >= 0; cursor -= 1) {
    const entry = entries[cursor] as Entry;
    if (total + entry.tokens > budget) continue;
    total += entry.tokens;
    kept.push(entry);
  }
  kept.reverse();

  const messages: ChatMessage[] = [];
  for (const text of systemTexts) messages.push({ role: 'system', content: text });
  for (const entry of kept) {
    messages.push({
      role: entry.role,
      content:
        entry.parts.length === 1 && entry.parts[0]?.type === 'text'
          ? (entry.parts[0] as { text: string }).text
          : entry.parts,
    });
  }

  return {
    messages,
    droppedMessages: entries.length - kept.length,
    estimatedTokens: total,
    budget,
  };
}
