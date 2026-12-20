import { isCanonicalUuid } from '../config.js';
import type { MessageRole, MessageStatus, ToolActivityDto } from '../../shared/api.js';

export const FORMAT_VERSION = 2;

/** Version 1 files predate tool blocks; they stay readable and are written back as 2. */
export const READABLE_FORMAT_VERSIONS: readonly number[] = [1, 2];

export const MESSAGE_STATUSES: readonly MessageStatus[] = [
  'complete',
  'cancelled',
  'failed',
  'timed_out',
  'interrupted',
];

export type BlockType = 'system' | 'user' | 'reasoning' | 'assistant' | 'tool';

export interface ConversationMeta {
  formatVersion: 1 | 2;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface ConversationBlock {
  type: BlockType;
  id: string;
  content: string;
  status?: MessageStatus;
  name?: string;
  toolStatus?: 'ok' | 'error';
  provider?: string;
  model?: string;
  attachments?: string[];
}

export interface ConversationDocument {
  meta: ConversationMeta;
  blocks: ConversationBlock[];
}

export type ParseOutcome =
  { ok: true; document: ConversationDocument } | { ok: false; reason: string; line: number };

export interface ConversationMessage {
  id: string;
  role: MessageRole;
  content: string;
  reasoning: string | null;
  status: MessageStatus | null;
  provider: string | null;
  model: string | null;
  attachments: string[];
  tools: ToolActivityDto[];
}

const TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const FRONT_MATTER_KEYS = ['formatVersion', 'title', 'createdAt', 'updatedAt'] as const;
const DELIMITER_LIKE_RE = /^[ \t]*<!--[ \t]*cc:/;
const ESCAPED_DELIMITER_LIKE_RE = /^\\+[ \t]*<!--[ \t]*cc:/;
const DELIMITER_RE =
  /^[ \t]*<!--[ \t]*cc:(system|user|reasoning|assistant|tool)((?:[ \t]+[A-Za-z]+=(?:"(?:[^"\\]|\\.)*"|[A-Za-z0-9._-]+))*)[ \t]*-->[ \t]*$/;
const ATTR_RE = /([A-Za-z]+)=("(?:[^"\\]|\\.)*"|[A-Za-z0-9._-]+)/g;
const FRONT_MATTER_LINE_RE = /^([A-Za-z0-9_-]+):(?:[ \t]+(.*))?$/;
const BLANK_RE = /^[ \t]*$/;

const ALLOWED_ATTRS: Record<BlockType, readonly string[]> = {
  system: ['id'],
  user: ['id', 'attachments'],
  reasoning: ['id'],
  assistant: ['id', 'status', 'provider', 'model'],
  tool: ['id', 'name', 'status'],
};

const TOOL_STATUSES: readonly string[] = ['ok', 'error'];
const TOOL_NAME_RE = /^[a-z][a-z0-9_]{1,40}$/;

function malformed(reason: string, line: number): ParseOutcome {
  return { ok: false, reason, line };
}

export function isValidTimestamp(value: string): boolean {
  if (!TIMESTAMP_RE.test(value)) return false;
  const parsed = new Date(value);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString() === value;
}

function isBlank(line: string | undefined): boolean {
  return line === undefined || BLANK_RE.test(line);
}

function stripOuterBlankLines(lines: string[]): string {
  let start = 0;
  let end = lines.length;
  while (start < end && isBlank(lines[start])) start += 1;
  while (end > start && isBlank(lines[end - 1])) end -= 1;
  return lines.slice(start, end).join('\n');
}

type Scalar = string | number | boolean | null;

function parseFrontMatterScalar(raw: string): Scalar {
  const value = raw.trim();
  if (value === '') return '';
  if (value.startsWith('"')) {
    if (!value.endsWith('"') || value.length < 2) throw new Error('unterminated quoted string');
    const parsed: unknown = JSON.parse(value);
    if (typeof parsed !== 'string') throw new Error('quoted scalar must be a string');
    return parsed;
  }
  if (value === 'true') return true;
  if (value === 'false') return false;
  if (value === 'null' || value === '~') return null;
  if (/^-?\d+$/.test(value)) return Number(value);
  if (/^-?\d+\.\d+$/.test(value)) return Number(value);
  return value;
}

interface ParsedAttrs {
  type: BlockType;
  attrs: Map<string, { value: string; quoted: boolean }>;
}

function parseDelimiterLine(line: string): ParsedAttrs | string {
  const match = DELIMITER_RE.exec(line);
  if (!match) return 'delimiter does not match the required grammar';
  const type = match[1] as BlockType;
  const attrSource = match[2] ?? '';
  const attrs = new Map<string, { value: string; quoted: boolean }>();
  let consumed = '';
  if (attrSource.trim() !== '') {
    ATTR_RE.lastIndex = 0;
    let attrMatch: RegExpExecArray | null;
    while ((attrMatch = ATTR_RE.exec(attrSource)) !== null) {
      consumed += attrMatch[0];
      const key = attrMatch[1] as string;
      const rawValue = attrMatch[2] as string;
      if (attrs.has(key)) return `duplicate attribute "${key}"`;
      if (!ALLOWED_ATTRS[type].includes(key))
        return `attribute "${key}" is not allowed on "${type}"`;
      if (rawValue.startsWith('"')) {
        let decoded: unknown;
        try {
          decoded = JSON.parse(rawValue);
        } catch {
          return `attribute "${key}" is not a valid quoted string`;
        }
        if (typeof decoded !== 'string') return `attribute "${key}" must be a string`;
        attrs.set(key, { value: decoded, quoted: true });
      } else {
        attrs.set(key, { value: rawValue, quoted: false });
      }
    }
    if (consumed.replace(/\s+/g, '') !== attrSource.replace(/\s+/g, '')) {
      return 'attributes are malformed';
    }
  }
  return { type, attrs };
}

function validateBlock(
  block: ConversationBlock,
  line: number,
  seenIds: Set<string>,
  previous: ConversationBlock | undefined,
): ParseOutcome | null {
  if (!block.id) return malformed('missing required attribute "id"', line);
  if (!isCanonicalUuid(block.id)) return malformed('id must be a canonical lowercase UUID', line);

  if (block.type === 'assistant') {
    if (!block.status) return malformed('assistant block requires a status', line);
    if (!MESSAGE_STATUSES.includes(block.status)) {
      return malformed(`unknown assistant status "${block.status}"`, line);
    }
    if (seenIds.has(block.id)) return malformed(`duplicate id ${block.id}`, line);
    seenIds.add(block.id);
    if (previous && previous.type === 'reasoning') {
      if (previous.id !== block.id) {
        return malformed('reasoning block must be followed by its assistant block', line);
      }
    }
  } else if (block.type === 'reasoning') {
    if (seenIds.has(block.id)) return malformed(`duplicate reasoning block for ${block.id}`, line);
    if (block.attachments) return malformed('reasoning blocks cannot have attachments', line);
  } else if (block.type === 'tool') {
    if (!block.name) return malformed('tool block requires a name', line);
    if (!TOOL_NAME_RE.test(block.name)) return malformed('tool name is not a valid name', line);
    if (!block.toolStatus) return malformed('tool block requires a status', line);
    if (!block.toolStatus || !TOOL_STATUSES.includes(block.toolStatus)) {
      return malformed(`unknown tool status "${block.toolStatus ?? ''}"`, line);
    }
    if (block.attachments) return malformed('tool blocks cannot have attachments', line);
    if (seenIds.has(block.id)) return malformed(`duplicate id ${block.id}`, line);
    seenIds.add(block.id);
  } else {
    if (seenIds.has(block.id)) return malformed(`duplicate id ${block.id}`, line);
    seenIds.add(block.id);
  }

  if (block.attachments) {
    if (block.attachments.length < 1 || block.attachments.length > 10) {
      return malformed('attachments must list between 1 and 10 ids', line);
    }
    for (const attachmentId of block.attachments) {
      if (!isCanonicalUuid(attachmentId)) {
        return malformed('attachment ids must be canonical lowercase UUIDs', line);
      }
    }
  }
  return null;
}

function validateStructure(blocks: ConversationBlock[], lines: number[]): ParseOutcome | null {
  const reasoningByAssistant = new Set<string>();
  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index] as ConversationBlock;
    if (block.type === 'tool') {
      /* Tool blocks, and the reasoning they produced, belong to the assistant
         turn below them: the run has to end on that turn's block. */
      let cursor = index + 1;
      while (blocks[cursor]?.type === 'tool' || blocks[cursor]?.type === 'reasoning') {
        cursor += 1;
      }
      if (blocks[cursor]?.type !== 'assistant') {
        return malformed(
          'a run of tool blocks must be followed by the assistant block it fed',
          lines[index] ?? 0,
        );
      }
      continue;
    }
    if (block.type !== 'reasoning') continue;
    const next = blocks[index + 1];
    if (!next || next.type !== 'assistant' || next.id !== block.id) {
      return malformed(
        'reasoning block must be immediately followed by its assistant block',
        lines[index] ?? 0,
      );
    }
    if (reasoningByAssistant.has(block.id)) {
      return malformed('at most one reasoning block per assistant', lines[index] ?? 0);
    }
    reasoningByAssistant.add(block.id);
  }
  return null;
}

export function parseConversation(source: string): ParseOutcome {
  let text = source;
  if (text.startsWith('\uFEFF')) text = text.slice(1);
  text = text.replace(/\r\n/g, '\n');
  const lines = text.split('\n');

  if (lines[0] !== '---') return malformed('file must start with front matter', 1);
  let end = -1;
  for (let index = 1; index < lines.length; index += 1) {
    if (lines[index] === '---') {
      end = index;
      break;
    }
  }
  if (end === -1) return malformed('unterminated front matter', 1);

  const values: Scalar[] = [];
  for (let index = 1; index < end; index += 1) {
    const rawLine = lines[index] as string;
    if (isBlank(rawLine) || rawLine.trimStart().startsWith('#')) continue;
    const match = FRONT_MATTER_LINE_RE.exec(rawLine);
    if (!match) return malformed('invalid front matter line', index + 1);
    const key = match[1] as string;
    const expected = FRONT_MATTER_KEYS[values.length];
    if (expected === undefined) return malformed('unexpected extra front matter key', index + 1);
    if (key !== expected) {
      return malformed(`front matter key "${key}" is missing, extra, or out of order`, index + 1);
    }
    try {
      values.push(parseFrontMatterScalar(match[2] ?? ''));
    } catch {
      return malformed('invalid front matter value', index + 1);
    }
  }
  if (values.length !== FRONT_MATTER_KEYS.length) {
    return malformed('front matter requires exactly formatVersion, title, createdAt, updatedAt', 2);
  }

  const [formatVersion, title, createdAt, updatedAt] = values;
  if (typeof formatVersion !== 'number' || !READABLE_FORMAT_VERSIONS.includes(formatVersion)) {
    return malformed('unsupported formatVersion', 2);
  }
  if (typeof title !== 'string' || title.length < 1 || title.length > 200 || /[\r\n]/.test(title)) {
    return malformed('title must be a string of 1-200 characters without line breaks', 3);
  }
  if (typeof createdAt !== 'string' || !isValidTimestamp(createdAt)) {
    return malformed('createdAt must be an ISO-8601 UTC timestamp', 4);
  }
  if (typeof updatedAt !== 'string' || !isValidTimestamp(updatedAt)) {
    return malformed('updatedAt must be an ISO-8601 UTC timestamp', 5);
  }

  const blocks: ConversationBlock[] = [];
  const blockLines: number[] = [];
  const seenIds = new Set<string>();
  let current: {
    type: BlockType;
    attrs: Map<string, { value: string; quoted: boolean }>;
    line: number;
    body: string[];
  } | null = null;

  const finish = (): ParseOutcome | null => {
    if (!current) return null;
    const attrs = current.attrs;
    const block: ConversationBlock = {
      type: current.type,
      id: attrs.get('id')?.value ?? '',
      content: stripOuterBlankLines(current.body),
    };
    if (current.type === 'assistant') {
      block.status = attrs.get('status')?.value as MessageStatus | undefined;
      if (attrs.has('provider')) block.provider = attrs.get('provider')?.value;
      if (attrs.has('model')) block.model = attrs.get('model')?.value;
    }
    if (current.type === 'tool') {
      block.toolStatus = attrs.get('status')?.value as 'ok' | 'error' | undefined;
      block.name = attrs.get('name')?.value;
    }
    if (current.type === 'user' && attrs.has('attachments')) {
      if (attrs.get('attachments')?.quoted !== true) {
        return malformed('attachments must be a quoted list', current.line);
      }
      const raw = attrs.get('attachments')?.value ?? '';
      block.attachments = raw.split(',').filter((entry) => entry.length > 0);
    }
    const error = validateBlock(block, current.line, seenIds, blocks.at(-1));
    if (error) return error;
    blocks.push(block);
    blockLines.push(current.line);
    current = null;
    return null;
  };

  for (let index = end + 1; index < lines.length; index += 1) {
    const line = lines[index] as string;
    const lineNumber = index + 1;
    if (DELIMITER_LIKE_RE.test(line)) {
      const parsed = parseDelimiterLine(line);
      if (typeof parsed === 'string') return malformed(parsed, lineNumber);
      const finished = finish();
      if (finished) return finished;
      current = { type: parsed.type, attrs: parsed.attrs, line: lineNumber, body: [] };
      continue;
    }
    if (ESCAPED_DELIMITER_LIKE_RE.test(line)) {
      const unescaped = line.slice(1);
      if (!current) return malformed('content before the first message delimiter', lineNumber);
      current.body.push(unescaped);
      continue;
    }
    if (!current) {
      if (isBlank(line)) continue;
      return malformed('content before the first message delimiter', lineNumber);
    }
    current.body.push(line);
  }

  const finished = finish();
  if (finished) return finished;

  const structureError = validateStructure(blocks, blockLines);
  if (structureError) return structureError;

  const document: ConversationDocument = {
    meta: {
      formatVersion: formatVersion as 1 | 2,
      title,
      createdAt,
      updatedAt,
    },
    blocks,
  };
  return { ok: true, document };
}

function quoteValue(value: string): string {
  return JSON.stringify(value)
    .replace(/&/g, '\\u0026')
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e');
}

function escapeBodyLine(line: string): string {
  return /^\\*[ \t]*<!--[ \t]*cc:/.test(line) ? `\\${line}` : line;
}

function serializeDelimiter(block: ConversationBlock): string {
  const parts = [`<!-- cc:${block.type}`, `id=${block.id}`];
  if (block.type === 'assistant') {
    parts.push(`status=${block.status}`);
    if (block.provider !== undefined) parts.push(`provider=${quoteValue(block.provider)}`);
    if (block.model !== undefined) parts.push(`model=${quoteValue(block.model)}`);
  }
  if (block.type === 'tool') {
    parts.push(`name=${block.name}`, `status=${block.toolStatus}`);
  }
  if (block.type === 'user' && block.attachments && block.attachments.length > 0) {
    parts.push(`attachments=${quoteValue(block.attachments.join(','))}`);
  }
  return `${parts.join(' ')} -->`;
}

/** Pure serializer. No clock, no randomness, no I/O. */
export function serializeConversation(document: ConversationDocument): string {
  const { meta } = document;
  let out =
    '---\n' +
    `formatVersion: ${meta.formatVersion === 1 ? 1 : FORMAT_VERSION}\n` +
    `title: ${quoteValue(meta.title)}\n` +
    `createdAt: ${quoteValue(meta.createdAt)}\n` +
    `updatedAt: ${quoteValue(meta.updatedAt)}\n` +
    '---\n';

  for (const block of document.blocks) {
    const body = block.content
      .split('\n')
      .map((line) => escapeBodyLine(line))
      .join('\n');
    out += `${serializeDelimiter(block)}\n${body}\n\n`;
  }
  if (out.endsWith('\n\n')) out = out.slice(0, -1);
  return out;
}

export function newConversationDocument(title: string, now: Date): ConversationDocument {
  const timestamp = now.toISOString();
  return {
    meta: {
      formatVersion: FORMAT_VERSION,
      title: normalizeTitle(title),
      createdAt: timestamp,
      updatedAt: timestamp,
    },
    blocks: [],
  };
}

export function normalizeTitle(title: string): string {
  const single = title.replace(/\s+/g, ' ').trim();
  const trimmed = single.length === 0 ? 'New conversation' : single;
  return trimmed.slice(0, 200);
}

export function autoTitle(firstUserMessage: string): string {
  const single = firstUserMessage.replace(/\s+/g, ' ').trim();
  if (single.length === 0) return 'New conversation';
  if (single.length <= 60) return normalizeTitle(single);
  const cut = single.slice(0, 60);
  const lastSpace = cut.lastIndexOf(' ');
  const shortened = lastSpace > 20 ? cut.slice(0, lastSpace) : cut;
  return normalizeTitle(shortened);
}

export function documentToMessages(document: ConversationDocument): ConversationMessage[] {
  const messages: ConversationMessage[] = [];
  let pendingReasoning: string | null = null;
  let pendingTools: ToolActivityDto[] = [];
  for (const block of document.blocks) {
    if (block.type === 'reasoning') {
      pendingReasoning = block.content;
      continue;
    }
    if (block.type === 'tool') {
      pendingTools.push({
        name: block.name ?? 'tool',
        label: block.content,
        status: block.toolStatus === 'error' ? 'error' : 'ok',
      });
      continue;
    }
    if (block.type === 'assistant') {
      messages.push({
        id: block.id,
        role: 'assistant',
        content: block.content,
        reasoning: pendingReasoning,
        status: block.status ?? 'complete',
        provider: block.provider ?? null,
        model: block.model ?? null,
        attachments: [],
        tools: pendingTools,
      });
      pendingReasoning = null;
      pendingTools = [];
      continue;
    }
    pendingReasoning = null;
    pendingTools = [];
    messages.push({
      id: block.id,
      role: block.type,
      content: block.content,
      reasoning: null,
      status: null,
      provider: null,
      model: null,
      attachments: block.attachments ?? [],
      tools: [],
    });
  }
  return messages;
}

export function messageCount(document: ConversationDocument): number {
  return document.blocks.filter((block) => block.type !== 'reasoning' && block.type !== 'tool')
    .length;
}

export function blocksFromMessages(messages: ConversationMessage[]): ConversationBlock[] {
  const blocks: ConversationBlock[] = [];
  for (const message of messages) {
    if (message.role === 'assistant' && message.reasoning && message.reasoning.length > 0) {
      blocks.push({ type: 'reasoning', id: message.id, content: message.reasoning });
    }
    if (message.role === 'assistant') {
      const block: ConversationBlock = {
        type: 'assistant',
        id: message.id,
        content: message.content,
        status: message.status ?? 'complete',
      };
      if (message.provider) block.provider = message.provider;
      if (message.model) block.model = message.model;
      blocks.push(block);
    } else if (message.role === 'user') {
      const block: ConversationBlock = { type: 'user', id: message.id, content: message.content };
      if (message.attachments.length > 0) block.attachments = [...message.attachments];
      blocks.push(block);
    } else {
      blocks.push({ type: 'system', id: message.id, content: message.content });
    }
  }
  return blocks;
}
