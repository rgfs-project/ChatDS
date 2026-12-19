import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import Busboy from 'busboy';
import type { IncomingMessage } from 'node:http';
import type { AttachmentDto, AttachmentRefDto } from '../../shared/api.js';
import type { Config } from '../config.js';
import { AppError, notFound } from '../errors.js';
import type { Logger } from '../logger.js';
import {
  atomicWriteFile,
  ensureDir,
  listDirEntries,
  readFileOrNull,
  removeDirSafe,
  writeJsonAtomic,
} from './fsAtomic.js';
import { KeyedLock } from './locks.js';
import { newUuid, Paths } from './paths.js';
import type { AttachmentLimits } from './settings.js';

export interface AttachmentMeta {
  id: string;
  ownerId: string;
  conversationId: string | null;
  messageId: string | null;
  filename: string;
  mediaType: string;
  kind: 'image' | 'text';
  size: number;
  sha256: string;
  createdAt: string;
}

const ALLOWED_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const TEXT_HINTS = new Set([
  'text/plain',
  'text/markdown',
  'text/x-markdown',
  'text/csv',
  'application/json',
  'application/x-ndjson',
  'application/javascript',
  'application/typescript',
  'text/javascript',
  'text/typescript',
  'text/html',
  'image/svg+xml',
]);

const EXTENSION_TYPES: Record<string, string> = {
  '.md': 'text/markdown',
  '.markdown': 'text/markdown',
  '.txt': 'text/plain',
  '.csv': 'text/csv',
  '.json': 'application/json',
  '.jsonl': 'application/x-ndjson',
  '.ts': 'text/typescript',
  '.tsx': 'text/typescript',
  '.js': 'text/javascript',
  '.jsx': 'text/javascript',
  '.mjs': 'text/javascript',
  '.cjs': 'text/javascript',
  '.py': 'text/x-python',
  '.rb': 'text/x-ruby',
  '.go': 'text/x-go',
  '.rs': 'text/x-rust',
  '.java': 'text/x-java',
  '.c': 'text/x-c',
  '.h': 'text/x-c',
  '.cpp': 'text/x-c++',
  '.hpp': 'text/x-c++',
  '.cs': 'text/x-csharp',
  '.php': 'text/x-php',
  '.sh': 'text/x-sh',
  '.sql': 'text/x-sql',
  '.yml': 'text/yaml',
  '.yaml': 'text/yaml',
  '.toml': 'text/x-toml',
  '.css': 'text/css',
  '.html': 'text/html',
  '.sqlite': 'application/octet-stream',
};

export interface SniffResult {
  kind: 'image' | 'text';
  mediaType: string;
}

function rejectUpload(message: string): AppError {
  return new AppError('UNSUPPORTED_MEDIA_TYPE', message);
}

function sanitizeFilename(raw: string | undefined): string {
  const base = path.basename((raw ?? '').trim());
  // Control characters are stripped on purpose: they are unsafe in headers and logs.
  // eslint-disable-next-line no-control-regex
  const cleaned = base.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (cleaned.length === 0 || cleaned === '.' || cleaned === '..') return 'upload';
  return cleaned.slice(0, 255);
}

function sniffImage(buffer: Buffer): string | null {
  if (
    buffer.length >= 8 &&
    buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return 'image/png';
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  if (buffer.length >= 6) {
    const header = buffer.subarray(0, 6).toString('ascii');
    if (header === 'GIF87a' || header === 'GIF89a') return 'image/gif';
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

export function imageDimensions(
  buffer: Buffer,
  mediaType: string,
): { width: number; height: number } | null {
  try {
    if (mediaType === 'image/png' && buffer.length >= 24) {
      return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
    }
    if (mediaType === 'image/gif' && buffer.length >= 10) {
      return { width: buffer.readUInt16LE(6), height: buffer.readUInt16LE(8) };
    }
    if (mediaType === 'image/webp' && buffer.length >= 30) {
      const chunk = buffer.subarray(12, 16).toString('ascii');
      if (chunk === 'VP8X') {
        const width = 1 + buffer.readUIntLE(24, 3);
        const height = 1 + buffer.readUIntLE(27, 3);
        return { width, height };
      }
      if (chunk === 'VP8 ') {
        return {
          width: buffer.readUInt16LE(26) & 0x3fff,
          height: buffer.readUInt16LE(28) & 0x3fff,
        };
      }
      if (chunk === 'VP8L') {
        const bits = buffer.readUInt32LE(21);
        return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
      }
    }
    if (mediaType === 'image/jpeg') {
      let offset = 2;
      while (offset + 9 < buffer.length) {
        if (buffer[offset] !== 0xff) {
          offset += 1;
          continue;
        }
        const marker = buffer[offset + 1] as number;
        if (
          marker >= 0xc0 &&
          marker <= 0xcf &&
          marker !== 0xc4 &&
          marker !== 0xc8 &&
          marker !== 0xcc
        ) {
          return {
            height: buffer.readUInt16BE(offset + 5),
            width: buffer.readUInt16BE(offset + 7),
          };
        }
        const length = buffer.readUInt16BE(offset + 2);
        if (length < 2) break;
        offset += 2 + length;
      }
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Content sniffing. The client's Content-Type and file extension are hints only;
 * an image is an image because of its magic bytes, and text must be valid UTF-8.
 */
export function sniffContent(buffer: Buffer, filename: string, hint: string): SniffResult {
  const imageType = sniffImage(buffer);
  if (imageType) {
    const lowerHint = hint.toLowerCase().split(';')[0]?.trim() ?? '';
    if (lowerHint.startsWith('image/') && lowerHint !== imageType) {
      throw rejectUpload('File contents do not match the declared image type');
    }
    return { kind: 'image', mediaType: imageType };
  }
  if (hint.toLowerCase().startsWith('image/')) {
    throw rejectUpload('File contents are not a supported image');
  }

  const trimmedStart = buffer.subarray(0, 4096).toString('utf8').trimStart().toLowerCase();
  if (trimmedStart.startsWith('<svg') || trimmedStart.startsWith('<?xml')) {
    throw rejectUpload('SVG and XML files are not supported');
  }
  if (trimmedStart.startsWith('<!doctype html') || trimmedStart.startsWith('<html')) {
    throw rejectUpload('HTML files are not supported');
  }
  if (buffer.includes(0)) throw rejectUpload('Binary files are not supported');

  try {
    new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    throw rejectUpload('Text files must be valid UTF-8');
  }

  const extension = path.extname(filename).toLowerCase();
  const loweredHint = hint.toLowerCase().split(';')[0]?.trim() ?? '';
  if (loweredHint === 'text/html' || extension === '.html' || extension === '.htm') {
    throw rejectUpload('HTML files are not supported');
  }
  let mediaType = 'text/plain';
  if (EXTENSION_TYPES[extension] && EXTENSION_TYPES[extension] !== 'application/octet-stream') {
    mediaType = EXTENSION_TYPES[extension] as string;
  } else if (
    TEXT_HINTS.has(loweredHint) &&
    loweredHint !== 'text/html' &&
    loweredHint !== 'image/svg+xml'
  ) {
    mediaType = loweredHint;
  }
  return { kind: 'text', mediaType };
}

export class AttachmentStore {
  private locks = new KeyedLock();

  constructor(
    private readonly paths: Paths,
    private readonly logger: Logger,
    private readonly config: Config,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Startup hygiene: incomplete uploads, stale temp files, expired pending attachments. */
  async init(userIds: string[]): Promise<void> {
    for (const userId of userIds) {
      const dir = this.paths.attachmentsDir(userId);
      for (const dirent of await listDirEntries(dir)) {
        const full = path.join(dir, dirent.name);
        if (dirent.isFile() && dirent.name.endsWith('.tmp')) {
          await fs.rm(full, { force: true }).catch(() => {});
          continue;
        }
        if (!dirent.isDirectory()) continue;
        const metaRaw = await readFileOrNull(path.join(full, 'meta.json'));
        if (metaRaw === null) {
          const blob = await readFileOrNull(path.join(full, 'blob'));
          if (blob !== null) {
            this.logger.warn('removing incomplete attachment upload', { userId });
            await removeDirSafe(full);
          }
        }
      }
      await this.gcPending(userId);
    }
  }

  async upload(
    userId: string,
    request: IncomingMessage,
    limits: AttachmentLimits,
  ): Promise<AttachmentMeta> {
    const attachmentsDir = this.paths.attachmentsDir(userId);
    await ensureDir(attachmentsDir);
    const tempPath = path.join(attachmentsDir, `.upload-${randomUUID()}.tmp`);
    const hash = createHash('sha256');
    const state = {
      size: 0,
      filename: 'upload',
      hint: 'application/octet-stream',
      tooLarge: false,
    };

    await new Promise<void>((resolve, reject) => {
      let busboy: Busboy.Busboy;
      try {
        busboy = Busboy({
          headers: request.headers,
          limits: { fileSize: limits.maxFileSize, files: 1, fields: 4, parts: 5 },
        });
      } catch {
        reject(new AppError('VALIDATION', 'Expected a multipart/form-data upload'));
        return;
      }

      let sawFile = false;
      let settled = false;
      let pipelineDone: Promise<void> = Promise.resolve();
      const fail = (error: Error): void => {
        if (settled) return;
        settled = true;
        reject(error);
      };
      const done = (): void => {
        if (settled) return;
        settled = true;
        resolve();
      };

      busboy.on('file', (fieldName, stream, info) => {
        if (fieldName !== 'file' || sawFile) {
          stream.resume();
          fail(new AppError('VALIDATION', 'Upload a single file in the "file" field'));
          return;
        }
        sawFile = true;
        state.filename = sanitizeFilename(info.filename);
        state.hint = String(info.mimeType ?? 'application/octet-stream');
        stream.on('data', (chunk: Buffer) => {
          state.size += chunk.length;
          hash.update(chunk);
        });
        stream.on('limit', () => {
          state.tooLarge = true;
        });
        stream.on('error', () => fail(new AppError('VALIDATION', 'The upload was interrupted')));
        pipelineDone = pipeline(stream, createWriteStream(tempPath, { mode: 0o600, flags: 'wx' }));
      });

      busboy.on('error', () => fail(new AppError('VALIDATION', 'Malformed multipart upload')));
      busboy.on('close', () => {
        if (!sawFile) {
          fail(new AppError('VALIDATION', 'Expected a file upload'));
          return;
        }
        pipelineDone.then(done, () =>
          fail(new AppError('VALIDATION', 'The upload could not be written')),
        );
      });
      request.pipe(busboy);
    });

    try {
      if (state.tooLarge) {
        throw new AppError('PAYLOAD_TOO_LARGE', 'The file exceeds the maximum attachment size');
      }
      if (state.size === 0) throw new AppError('VALIDATION', 'The uploaded file is empty');
      const buffer = await fs.readFile(tempPath);
      if (buffer.length !== state.size) {
        throw new AppError('VALIDATION', 'The upload was incomplete');
      }
      const sha256 = hash.digest('hex');
      const sniffed = sniffContent(buffer, state.filename, state.hint);
      if (sniffed.kind === 'image') {
        const dimensions = imageDimensions(buffer, sniffed.mediaType);
        if (dimensions) {
          const pixels = dimensions.width * dimensions.height;
          if (pixels > this.config.maxImagePixels) {
            throw new AppError('PAYLOAD_TOO_LARGE', 'The image dimensions are too large');
          }
        }
      }

      const id = newUuid();
      return await this.locks.run(`quota:${userId}`, async () => {
        const total = await this.totalBytes(userId);
        if (total + state.size > limits.maxTotalBytesPerUser) {
          throw new AppError('QUOTA_EXCEEDED', 'The attachment storage quota is exhausted');
        }
        const meta: AttachmentMeta = {
          id,
          ownerId: userId,
          conversationId: null,
          messageId: null,
          filename: state.filename,
          mediaType: sniffed.mediaType,
          kind: sniffed.kind,
          size: state.size,
          sha256,
          createdAt: this.now().toISOString(),
        };
        const dir = this.paths.attachmentDir(userId, id);
        await ensureDir(dir);
        await fs.rename(tempPath, path.join(dir, 'blob'));
        await writeJsonAtomic(this.paths.attachmentMeta(userId, id), meta);
        return meta;
      });
    } finally {
      await fs.rm(tempPath, { force: true }).catch(() => {});
    }
  }

  async get(userId: string, attachmentId: string): Promise<AttachmentMeta> {
    const raw = await readFileOrNull(this.paths.attachmentMeta(userId, attachmentId));
    if (raw === null) throw notFound('Attachment');
    let meta: AttachmentMeta;
    try {
      meta = JSON.parse(raw) as AttachmentMeta;
    } catch {
      this.logger.warn('unreadable attachment metadata', { userId, attachmentId });
      throw notFound('Attachment');
    }
    if (meta.ownerId !== userId) throw notFound('Attachment');
    return meta;
  }

  async tryGet(userId: string, attachmentId: string): Promise<AttachmentMeta | null> {
    try {
      return await this.get(userId, attachmentId);
    } catch {
      return null;
    }
  }

  async resolveRefs(userId: string, ids: string[]): Promise<AttachmentRefDto[]> {
    const refs: AttachmentRefDto[] = [];
    for (const id of ids) {
      const meta = Paths.isSafeDisplayFilename(id) ? await this.tryGet(userId, id) : null;
      if (meta) {
        refs.push({
          id: meta.id,
          filename: meta.filename,
          mediaType: meta.mediaType,
          kind: meta.kind,
          size: meta.size,
          missing: false,
        });
      } else {
        refs.push({
          id,
          filename: 'Missing attachment',
          mediaType: 'application/octet-stream',
          kind: 'text',
          size: 0,
          missing: true,
        });
      }
    }
    return refs;
  }

  async blobPath(userId: string, attachmentId: string): Promise<string> {
    await this.get(userId, attachmentId);
    return this.paths.attachmentBlob(userId, attachmentId);
  }

  async toDto(userId: string, meta: AttachmentMeta): Promise<AttachmentDto> {
    return {
      id: meta.id,
      filename: meta.filename,
      mediaType: meta.mediaType,
      kind: meta.kind,
      size: meta.size,
      linked: meta.conversationId !== null,
      createdAt: meta.createdAt,
    };
  }

  async list(userId: string): Promise<AttachmentMeta[]> {
    const metas: AttachmentMeta[] = [];
    for (const dirent of await listDirEntries(this.paths.attachmentsDir(userId))) {
      if (!dirent.isDirectory()) continue;
      const meta = await this.tryGet(userId, dirent.name);
      if (meta) metas.push(meta);
    }
    return metas;
  }

  async totalBytes(userId: string): Promise<number> {
    return (await this.list(userId)).reduce((sum, meta) => sum + meta.size, 0);
  }

  async delete(userId: string, attachmentId: string): Promise<void> {
    await this.locks.run(`attachment:${userId}:${attachmentId}`, async () => {
      const meta = await this.get(userId, attachmentId);
      if (meta.conversationId !== null) {
        throw new AppError('CONFLICT', 'Linked attachments cannot be deleted directly');
      }
      await removeDirSafe(this.paths.attachmentDir(userId, attachmentId));
    });
  }

  /** Verifies ownership and pending state, then links attachments to a persisted message. */
  async link(
    userId: string,
    attachmentIds: string[],
    conversationId: string,
    messageId: string,
  ): Promise<void> {
    for (const attachmentId of attachmentIds) {
      const meta = await this.get(userId, attachmentId);
      if (meta.conversationId !== null) {
        throw new AppError('CONFLICT', 'That attachment is already linked to a message');
      }
    }
    for (const attachmentId of attachmentIds) {
      const meta = await this.get(userId, attachmentId);
      await writeJsonAtomic(this.paths.attachmentMeta(userId, attachmentId), {
        ...meta,
        conversationId,
        messageId,
      });
    }
  }

  async deleteLinkedToConversation(userId: string, conversationId: string): Promise<number> {
    let removed = 0;
    for (const meta of await this.list(userId)) {
      if (meta.conversationId !== conversationId) continue;
      await removeDirSafe(this.paths.attachmentDir(userId, meta.id));
      removed += 1;
    }
    return removed;
  }

  async gcPending(userId: string): Promise<number> {
    const ttl = this.config.attachmentPendingTtlMs;
    const cutoff = this.now().getTime() - ttl;
    let removed = 0;
    for (const meta of await this.list(userId)) {
      if (meta.conversationId !== null) continue;
      if (Date.parse(meta.createdAt) < cutoff) {
        await removeDirSafe(this.paths.attachmentDir(userId, meta.id));
        removed += 1;
      }
    }
    return removed;
  }

  /**
   * Startup reconciliation: attachments referenced by Markdown become linked,
   * and linked attachments that Markdown does not reference go back to pending.
   */
  async reconcile(
    userId: string,
    documents: Array<{
      id: string;
      blocks: Array<{ type: string; id: string; attachments?: string[] }>;
    }>,
  ): Promise<void> {
    const referenced = new Map<string, { conversationId: string; messageId: string }>();
    for (const document of documents) {
      for (const block of document.blocks) {
        if (block.type !== 'user' || !block.attachments) continue;
        for (const attachmentId of block.attachments) {
          referenced.set(attachmentId, {
            conversationId: document.id,
            messageId: block.id,
          });
        }
      }
    }
    for (const meta of await this.list(userId)) {
      const link = referenced.get(meta.id);
      if (link) {
        if (meta.conversationId !== link.conversationId || meta.messageId !== link.messageId) {
          await writeJsonAtomic(this.paths.attachmentMeta(userId, meta.id), {
            ...meta,
            conversationId: link.conversationId,
            messageId: link.messageId,
          });
        }
      } else if (meta.conversationId !== null) {
        await writeJsonAtomic(this.paths.attachmentMeta(userId, meta.id), {
          ...meta,
          conversationId: null,
          messageId: null,
        });
      }
    }
  }

  async deleteAllForUser(userId: string): Promise<void> {
    await removeDirSafe(this.paths.attachmentsDir(userId));
  }

  async readTextForPrompt(userId: string, attachmentId: string, maxBytes: number): Promise<string> {
    await this.get(userId, attachmentId);
    const buffer = await fs.readFile(this.paths.attachmentBlob(userId, attachmentId));
    const slice = buffer.subarray(0, maxBytes);
    const text = slice.toString('utf8');
    const truncated = buffer.length > maxBytes;
    return truncated ? `${text}\n\n[truncated ${buffer.length - maxBytes} bytes]` : text;
  }

  async readBase64(
    userId: string,
    attachmentId: string,
  ): Promise<{ mediaType: string; data: string }> {
    const meta = await this.get(userId, attachmentId);
    const buffer = await fs.readFile(this.paths.attachmentBlob(userId, attachmentId));
    return { mediaType: meta.mediaType, data: buffer.toString('base64') };
  }

  async writeFromBuffer(
    userId: string,
    filename: string,
    hint: string,
    buffer: Buffer,
    limits: AttachmentLimits,
  ): Promise<AttachmentMeta> {
    const sniffed = sniffContent(buffer, filename, hint);
    const id = newUuid();
    return this.locks.run(`quota:${userId}`, async () => {
      const total = await this.totalBytes(userId);
      if (total + buffer.length > limits.maxTotalBytesPerUser) {
        throw new AppError('QUOTA_EXCEEDED', 'The attachment storage quota is exhausted');
      }
      const dir = this.paths.attachmentDir(userId, id);
      await ensureDir(dir);
      await atomicWriteFile(path.join(dir, 'blob'), buffer);
      const meta: AttachmentMeta = {
        id,
        ownerId: userId,
        conversationId: null,
        messageId: null,
        filename: sanitizeFilename(filename),
        mediaType: sniffed.mediaType,
        kind: sniffed.kind,
        size: buffer.length,
        sha256: createHash('sha256').update(buffer).digest('hex'),
        createdAt: this.now().toISOString(),
      };
      await writeJsonAtomic(this.paths.attachmentMeta(userId, id), meta);
      return meta;
    });
  }
}

export { ALLOWED_IMAGE_TYPES };
