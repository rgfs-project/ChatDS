import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type {
  ChangeEvent,
  ClipboardEvent,
  DragEvent,
  FormEvent,
  KeyboardEvent,
  ReactNode,
} from 'react';
import { ArrowUp, EyeOff, Plus, RefreshCw, Square, WifiOff } from 'lucide-react';
import type { AttachmentDto } from '@shared/api';
import { LIMITS } from '@shared/api';
import { api } from '../api/endpoints';
import { isAbortError } from '../api/client';
import { ATTACHMENT_MAX_PER_MESSAGE, validateAttachmentFile } from '../lib/attachments';
import { cx } from '../lib/cn';
import { clearDraft, draftKey, getDraft, saveDraft } from '../lib/drafts';
import { errorMessage, isUnauthenticated } from '../lib/errors';
import { formatNumber } from '../lib/format';
import { useChat } from '../state/chat';
import { useConversations } from '../state/conversations';
import { useModels } from '../state/models';
import { Button, IconButton } from './ui/Button';
import { ModelSelector } from './ModelSelector';
import { ComposerAttachmentList } from './ComposerAttachments';
import type { ComposerAttachment } from './ComposerAttachments';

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

function dtoToItem(dto: AttachmentDto): ComposerAttachment {
  return {
    localId: newLocalId(),
    file: null,
    dto,
    status: 'ready',
    progress: 100,
    error: null,
  };
}

export interface ComposerProps {
  variant?: 'dock' | 'welcome';
}

const STARTERS = ['What can you do?', 'How is my data stored?'];

export function Composer({ variant = 'dock' }: ComposerProps) {
  const chat = useChat();
  const conversations = useConversations();
  const models = useModels();
  const conversationId = chat.conversationId;
  const key = draftKey(conversationId);

  const [text, setText] = useState(() => getDraft(key).text);
  const [items, setItems] = useState<ComposerAttachment[]>(() =>
    getDraft(key).attachments.map(dtoToItem),
  );
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  // Adopting a newly created conversation (or switching conversations) loads
  // that conversation's draft instead of discarding what was already typed.
  useEffect(() => {
    const draft = getDraft(key);
    setText(draft.text);
    setItems(draft.attachments.map(dtoToItem));
    setValidationErrors([]);
    setLocalError(null);
  }, [key]);
  const [localError, setLocalError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadControllers = useRef(new Map<string, AbortController>());
  const noteId = useId();
  const activeLastSentNonce =
    chat.lastSent && chat.lastSent.conversationId === conversationId ? chat.lastSent.nonce : null;
  // Start unhandled so a composer that mounts after adoption still clears the
  // draft that was just sent; a nonce is only marked handled once its effect runs.
  const handledSentNonce = useRef<number | null>(null);

  const readyItems = items.filter(
    (item): item is ComposerAttachment & { dto: AttachmentDto } =>
      item.status === 'ready' && item.dto !== null,
  );
  const uploadingCount = items.filter((item) => item.status === 'uploading').length;
  const hasImages = readyItems.some((item) => item.dto.kind === 'image');

  const selection = models.selectionFor(conversationId);
  const selected = models.findModel(selection);
  const providerUnavailable = selected?.provider.status === 'unavailable';
  const lacksVision = Boolean(hasImages && selected && !selected.model.capabilities.vision);
  const generationActive = Boolean(chat.generation);
  const creatingConversation = conversations.creating && !conversationId;
  const busy = generationActive || chat.sending || submitting || creatingConversation;
  const loadingConversation = chat.loadStatus === 'loading';
  const controlsDisabled = busy || loadingConversation;

  const overLimit = text.length > LIMITS.messageMax;
  const canSubmit =
    !busy &&
    !loadingConversation &&
    !providerUnavailable &&
    !lacksVision &&
    !overLimit &&
    selected !== null &&
    uploadingCount === 0 &&
    (text.trim().length > 0 || readyItems.length > 0);

  useEffect(() => {
    // While a send is in flight the visual composer is intentionally cleared.
    // Do not persist that transient empty state; the send either clears the
    // draft on success or restores it on failure.
    if (submitting) return;
    const ready = items
      .filter((item) => item.status === 'ready' && item.dto)
      .map((item) => item.dto as AttachmentDto);
    saveDraft(key, { text, attachments: ready });
  }, [key, text, items, submitting]);

  useEffect(() => {
    const controllers = uploadControllers.current;
    return () => {
      for (const controller of controllers.values()) controller.abort();
      controllers.clear();
    };
  }, []);

  useEffect(() => {
    if (activeLastSentNonce === null) return;
    if (handledSentNonce.current === activeLastSentNonce) return;
    handledSentNonce.current = activeLastSentNonce;
    setText('');
    setItems([]);
    setValidationErrors([]);
    setLocalError(null);
    saveDraft(key, { text: '', attachments: [] });
  }, [activeLastSentNonce, key]);

  useLayoutEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    element.style.height = 'auto';
    element.style.height = `${Math.min(element.scrollHeight, 220)}px`;
  }, [text]);

  const updateItem = useCallback((localId: string, patch: Partial<ComposerAttachment>) => {
    setItems((current) =>
      current.map((item) => (item.localId === localId ? { ...item, ...patch } : item)),
    );
  }, []);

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
    [controlsDisabled, items, startUpload],
  );

  const removeItem = (localId: string) => {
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
  };

  const onFileInput = (event: ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files ? Array.from(event.target.files) : [];
    addFiles(files);
    event.target.value = '';
  };

  const onDragEnter = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (controlsDisabled) return;
    dragDepth.current += 1;
    setDragging(true);
  };

  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (!controlsDisabled) event.dataTransfer.dropEffect = 'copy';
  };

  const onDragLeave = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    if (controlsDisabled) return;
    addFiles(Array.from(event.dataTransfer.files));
  };

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    if (controlsDisabled) return;
    const files = Array.from(event.clipboardData.files).filter((file) =>
      file.type.startsWith('image/'),
    );
    if (files.length > 0) {
      event.preventDefault();
      addFiles(files);
    }
  };

  const onTextChange = (value: string) => {
    setText(value);
    setLocalError(null);
    if (chat.sendError) chat.dismissSendError();
  };

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSubmit || !selected) return;
    const pendingText = text;
    const pendingItems = items;
    setSubmitting(true);
    setLocalError(null);
    // Clear immediately, like a native chat input, so the optimistic message is
    // the single visible copy while the request starts. The draft is restored
    // if the send fails (including a 401 that unmounts this composer).
    setText('');
    setItems([]);
    setValidationErrors([]);
    clearDraft(key);
    try {
      await chat.sendMessage({
        content: pendingText.trim().length > 0 ? pendingText : '',
        attachmentIds: readyItems.map((item) => item.dto.id),
        attachments: readyItems.map((item) => item.dto),
        providerId: selected.provider.id,
        modelId: selected.model.id,
      });
    } catch (error) {
      setText(pendingText);
      setItems(pendingItems);
      saveDraft(key, {
        text: pendingText,
        attachments: pendingItems
          .filter((item) => item.status === 'ready' && item.dto)
          .map((item) => item.dto as AttachmentDto),
      });
      if (!isUnauthenticated(error)) setLocalError(errorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey) return;
    if (event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (canSubmit) event.currentTarget.form?.requestSubmit();
  };

  const onStop = async () => {
    setStopping(true);
    try {
      await chat.stopGeneration();
    } finally {
      setStopping(false);
    }
  };

  const sendErrorText = localError ?? (chat.sendError ? errorMessage(chat.sendError) : null);

  let note: ReactNode = null;
  if (controlsDisabled && loadingConversation) {
    note = <p className="composer__note">Loading conversation…</p>;
  } else if (models.status === 'loading' && models.providers.length === 0) {
    note = <p className="composer__note">Loading models…</p>;
  } else if (models.noModels) {
    note = (
      <p className="composer__note">
        No models are available. An administrator needs to add a provider.
      </p>
    );
  } else if (models.allUnavailable) {
    note = (
      <p className="composer__note composer__note--error">
        <WifiOff size={14} strokeWidth={1.8} aria-hidden="true" />
        All providers are unavailable.
        <button type="button" className="text-button" onClick={() => void models.load()}>
          Retry
        </button>
      </p>
    );
  } else if (providerUnavailable) {
    note = (
      <p className="composer__note composer__note--error">
        The selected provider is unavailable. Choose another model.
      </p>
    );
  } else if (models.error) {
    note = (
      <p className="composer__note composer__note--error">
        The model list may be out of date.
        <button type="button" className="text-button" onClick={() => void models.load()}>
          Refresh
        </button>
      </p>
    );
  }

  return (
    <div
      className={cx(
        'composer-dock',
        variant === 'welcome' && 'composer-dock--welcome',
        dragging && 'is-dragging',
      )}
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <div className="composer-wrap">
        {sendErrorText ? (
          <p className="composer__error" role="alert">
            {sendErrorText}
          </p>
        ) : null}

        {lacksVision ? (
          <p className="composer__warning" role="note">
            <EyeOff size={14} strokeWidth={1.8} aria-hidden="true" />
            {selected?.model.name} cannot read images. Choose a vision-capable model to send these
            attachments.
          </p>
        ) : null}

        {note}

        <form
          className="composer"
          aria-label="Message composer"
          aria-busy={busy || undefined}
          onSubmit={(event) => void onSubmit(event)}
        >
          <ComposerAttachmentList items={items} disabled={submitting} onRemove={removeItem} />

          {validationErrors.length > 0 ? (
            <ul className="composer__validation" role="alert">
              {validationErrors.map((message) => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          ) : null}

          <textarea
            ref={textareaRef}
            className="composer__input"
            value={text}
            rows={1}
            maxLength={LIMITS.messageMax}
            placeholder={generationActive ? 'Waiting for the response to finish…' : 'Ask ChatDS…'}
            aria-label="Message"
            aria-describedby={noteId}
            disabled={controlsDisabled}
            onChange={(event) => onTextChange(event.target.value)}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
          />

          <div className="composer__toolbar">
            <div className="composer__tools">
              <input
                ref={fileInputRef}
                type="file"
                className="sr-only"
                accept={ACCEPT}
                multiple
                tabIndex={-1}
                onChange={onFileInput}
                aria-hidden="true"
              />
              <IconButton
                label="Attach files"
                size="sm"
                disabled={controlsDisabled}
                onClick={() => fileInputRef.current?.click()}
              >
                <Plus size={18} strokeWidth={1.8} aria-hidden="true" />
              </IconButton>
              <ModelSelector
                conversationId={conversationId}
                disabled={controlsDisabled}
                hasImageAttachments={hasImages}
              />
            </div>

            <div className="composer__submit">
              {text.length > 0 ? (
                <span
                  className={cx(
                    'composer__count',
                    overLimit && 'composer__count--over',
                    text.length > LIMITS.messageMax * 0.9 && 'composer__count--near',
                  )}
                  aria-label={`${formatNumber(text.length)} of ${formatNumber(LIMITS.messageMax)} characters`}
                >
                  {formatNumber(text.length)} / {formatNumber(LIMITS.messageMax)}
                </span>
              ) : null}
              {uploadingCount > 0 ? (
                <span className="composer__uploading">
                  Uploading {uploadingCount} {uploadingCount === 1 ? 'file' : 'files'}…
                </span>
              ) : null}
              <Button
                type={generationActive ? 'button' : 'submit'}
                variant={generationActive ? 'subtle' : 'primary'}
                size="md"
                iconOnly
                className={generationActive ? 'composer__stop' : 'composer__send'}
                onClick={generationActive ? () => void onStop() : undefined}
                disabled={generationActive ? false : !canSubmit}
                loading={generationActive ? stopping : submitting || chat.sending}
                aria-label={generationActive ? 'Stop response' : 'Send message'}
                aria-describedby={noteId}
                title={
                  generationActive
                    ? 'Stop response'
                    : lacksVision
                      ? 'Choose a vision-capable model'
                      : providerUnavailable
                        ? 'The selected provider is unavailable'
                        : 'Send message'
                }
              >
                {generationActive ? (
                  <Square size={15} strokeWidth={2} aria-hidden="true" />
                ) : (
                  <ArrowUp size={18} strokeWidth={2.1} aria-hidden="true" />
                )}
              </Button>
            </div>
          </div>
        </form>

        {variant === 'welcome' ? (
          <div className="composer__starters">
            {STARTERS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                className="starter-chip"
                disabled={controlsDisabled}
                onClick={() => {
                  onTextChange(prompt);
                  textareaRef.current?.focus();
                }}
              >
                {prompt}
              </button>
            ))}
          </div>
        ) : null}

        <p className="composer__hint" id={noteId}>
          Enter to send · Shift+Enter for a new line
          {models.error ? (
            <>
              {' '}
              <button type="button" className="text-button" onClick={() => void models.load()}>
                <RefreshCw size={12} strokeWidth={1.8} aria-hidden="true" /> Retry models
              </button>
            </>
          ) : null}
        </p>
      </div>

      {dragging ? (
        <div className="composer__drop" aria-hidden="true">
          Drop files to attach
        </div>
      ) : null}
    </div>
  );
}
