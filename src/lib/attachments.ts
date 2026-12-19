import type { AttachmentDto, AttachmentRefDto } from '@shared/api';
import { LIMITS } from '@shared/api';
import { formatBytes } from './format';

/** Server limits remain authoritative; these mirror the documented defaults. */
export const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
export const ATTACHMENT_MAX_PER_MESSAGE = LIMITS.maxAttachmentsPerMessage;

const IMAGE_MIME = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif']);
const TEXT_MIME = new Set([
  'text/plain',
  'text/markdown',
  'text/csv',
  'text/x-markdown',
  'application/json',
  'application/x-ndjson',
  'application/xml',
  'text/xml',
  'application/x-yaml',
  'text/yaml',
  'text/x-python',
  'text/javascript',
  'application/javascript',
  'text/x-typescript',
  'text/x-java-source',
  'text/x-c',
  'text/x-c++',
  'text/html',
  'text/css',
  'application/toml',
]);
const TEXT_EXT = new Set([
  'txt',
  'text',
  'md',
  'markdown',
  'mdx',
  'csv',
  'tsv',
  'json',
  'jsonl',
  'ndjson',
  'xml',
  'yaml',
  'yml',
  'toml',
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'py',
  'go',
  'rs',
  'java',
  'kt',
  'kts',
  'c',
  'h',
  'cc',
  'cpp',
  'cxx',
  'hpp',
  'cs',
  'rb',
  'php',
  'swift',
  'scala',
  'sh',
  'bash',
  'zsh',
  'fish',
  'ps1',
  'bat',
  'sql',
  'css',
  'scss',
  'less',
  'html',
  'htm',
  'vue',
  'svelte',
  'astro',
  'ini',
  'cfg',
  'conf',
  'env',
  'log',
  'tex',
  'r',
  'lua',
  'pl',
  'dart',
  'ex',
  'exs',
  'erl',
  'hs',
  'clj',
  'graphql',
  'gql',
  'proto',
]);

export type AttachmentFileKind = 'image' | 'text';

export type AttachmentValidation =
  { ok: true; kind: AttachmentFileKind } | { ok: false; message: string };

export function fileExtension(name: string): string {
  const base = name.replaceAll('\\', '/').split('/').pop() ?? name;
  const index = base.lastIndexOf('.');
  if (index <= 0 || index === base.length - 1) return '';
  return base.slice(index + 1).toLowerCase();
}

export function isImageFile(file: File): boolean {
  if (IMAGE_MIME.has(file.type)) return true;
  return IMAGE_EXT.has(fileExtension(file.name));
}

export function validateAttachmentFile(file: File): AttachmentValidation {
  if (file.name.length > LIMITS.attachmentFilenameMax) {
    return { ok: false, message: 'That file name is too long.' };
  }
  if (file.size === 0) {
    return { ok: false, message: `${file.name} is empty.` };
  }
  if (file.size > ATTACHMENT_MAX_BYTES) {
    return {
      ok: false,
      message: `${file.name} is ${formatBytes(file.size)}. The limit is ${formatBytes(
        ATTACHMENT_MAX_BYTES,
      )}.`,
    };
  }

  const extension = fileExtension(file.name);
  const type = file.type.toLowerCase();

  if (type === 'image/svg+xml' || extension === 'svg') {
    return { ok: false, message: 'SVG files are not supported.' };
  }
  if (type.startsWith('image/')) {
    if (IMAGE_MIME.has(type)) return { ok: true, kind: 'image' };
    return { ok: false, message: 'Only PNG, JPEG, WebP, and GIF images are supported.' };
  }
  if (IMAGE_EXT.has(extension) && (!type || type === 'application/octet-stream')) {
    return { ok: true, kind: 'image' };
  }
  if (type.startsWith('text/') || TEXT_MIME.has(type)) {
    return { ok: true, kind: 'text' };
  }
  if (TEXT_EXT.has(extension)) {
    return { ok: true, kind: 'text' };
  }

  return {
    ok: false,
    message: 'Attach PNG, JPEG, WebP, GIF, or plain-text/code files.',
  };
}

export function attachmentRefFromDto(dto: AttachmentDto): AttachmentRefDto {
  return {
    id: dto.id,
    filename: dto.filename,
    mediaType: dto.mediaType,
    kind: dto.kind,
    size: dto.size,
    missing: false,
  };
}
