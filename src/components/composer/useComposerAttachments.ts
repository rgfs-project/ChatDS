import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { AttachmentDto } from '@shared/api';
import { api } from '../../api/endpoints';
import { isAbortError } from '../../api/client';
import { ATTACHMENT_MAX_PER_MESSAGE, validateAttachmentFile } from '../../lib/attachments';
import { errorMessage } from '../../lib/errors';
import type { ComposerAttachment } from '../ComposerAttachments';

const ACCEPT = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  '.txt',
  '.md',
  '.markdown',
  '.csv',
  '.tsv',
  '.json',
  '.jsonl',
  '.xml',
  '.yaml',
  '.yml',
  '.toml',
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.py',
  '.go',
  '.rs',
  '.java',
  '.c',
  '.h',
  '.cpp',
  '.hpp',
  '.cs',
  '.rb',
  '.php',
  '.swift',
  '.sh',
  '.sql',
  '.css',
  '.html',
  '.log',
].join(',');

function newLocalId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `attachment-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function dtoToItem(dto: AttachmentDto): ComposerAttachment {
  return {
    localId: newLocalId(),
    file: null,
    dto,
    status: 'ready',
    progress: 100,
    error: null,
  };
}

export { ACCEPT };

export interface ComposerUploads {
  readyItems: Array<ComposerAttachment & { dto: AttachmentDto }>;
  uploadingCount: number;
  hasImages: boolean;
  validationErrors: string[];
  setValidationErrors: (errors: string[]) => void;
  addFiles: (files: File[]) => void;
  removeItem: (localId: string) => void;
}

/**
 * The upload lifecycle for the composer's attachments: what may be added, what
 * is still uploading, and what can be sent. The item list itself belongs to the
 * caller (it is draft state that survives conversation switches); this hook
 * only moves items through it.
 */
export function useComposerUploads(
  items: ComposerAttachment[],
  setItems: Dispatch<SetStateAction<ComposerAttachment[]>>,
  controlsDisabled: boolean,
): ComposerUploads {
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const uploadControllers = useRef(new Map<string, AbortController>());

  const readyItems = items.filter(
    (item): item is ComposerAttachment & { dto: AttachmentDto } =>
      item.status === 'ready' && item.dto !== null,
  );
  const uploadingCount = items.filter((item) => item.status === 'uploading').length;
  const hasImages = readyItems.some((item) => item.dto.kind === 'image');

  const updateItem = useCallback(
    (localId: string, patch: Partial<ComposerAttachment>) => {
      setItems((current) =>
        current.map((item) => (item.localId === localId ? { ...item, ...patch } : item)),
      );
    },
    [setItems],
  );

  const startUpload = useCallback(
    async (localId: string, file: File) => {
      const controller = new AbortController();
      uploadControllers.current.set(localId, controller);
      try {
        const dto = await api.uploadAttachment(file, {
          signal: controller.signal,
          onProgress: (progress) => updateItem(localId, { progress }),
        });
        updateItem(localId, { status: 'ready', dto, progress: 100, error: null });
      } catch (error) {
        if (isAbortError(error)) return;
        updateItem(localId, {
          status: 'error',
          error: errorMessage(error),
          progress: 0,
        });
      } finally {
        uploadControllers.current.delete(localId);
      }
    },
    [updateItem],
  );

  const addFiles = useCallback(
    (files: File[]) => {
      if (controlsDisabled || files.length === 0) return;
      const activeCount = items.filter((item) => item.status !== 'error').length;
      const slots = Math.max(0, ATTACHMENT_MAX_PER_MESSAGE - activeCount);
      const errors: string[] = [];
      const accepted: Array<{ localId: string; file: File }> = [];

      for (const file of files) {
        if (accepted.length >= slots) {
          errors.push(`You can attach up to ${ATTACHMENT_MAX_PER_MESSAGE} files per message.`);
          break;
        }
        const validation = validateAttachmentFile(file);
        if (!validation.ok) {
          errors.push(validation.message);
          continue;
        }
        accepted.push({ localId: newLocalId(), file });
      }

      setValidationErrors(errors);
      if (accepted.length === 0) return;

      setItems((current) => [
        ...current,
        ...accepted.map(({ localId, file }) => ({
          localId,
          file,
          dto: null,
          status: 'uploading' as const,
          progress: 0,
          error: null,
        })),
      ]);

      for (const { localId, file } of accepted) {
        void startUpload(localId, file);
      }
    },
    [controlsDisabled, items, setItems, startUpload],
  );
  const removeItem = useCallback(
    (localId: string) => {
      const item = items.find((entry) => entry.localId === localId);
      uploadControllers.current.get(localId)?.abort();
      uploadControllers.current.delete(localId);
      if (item?.dto) {
        void api.deleteAttachment(item.dto.id).catch(() => {
          // The pending attachment will be cleaned up by the server TTL.
        });
      }
      setItems((current) => current.filter((entry) => entry.localId !== localId));
      setValidationErrors([]);
    },
    [items, setItems],
  );

  useEffect(() => {
    const controllers = uploadControllers.current;
    return () => {
      for (const controller of controllers.values()) controller.abort();
      controllers.clear();
    };
  }, []);

  return {
    readyItems,
    uploadingCount,
    hasImages,
    validationErrors,
    setValidationErrors,
    addFiles,
    removeItem,
  };
}
