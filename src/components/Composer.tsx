import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ClipboardEvent, FormEvent, KeyboardEvent } from 'react';
import { ArrowUp, EyeOff, Plus, RefreshCw, Square } from 'lucide-react';
import type { AttachmentDto } from '@shared/api';
import { LIMITS } from '@shared/api';
import { errorMessage, isUnauthenticated } from '../lib/errors';
import { clearDraft, draftKey, getDraft, saveDraft } from '../lib/drafts';
import { cx } from '../lib/cn';
import { useChat } from '../state/chat';
import { useConversations } from '../state/conversations';
import { useModels } from '../state/models';
import { Button, IconButton } from './ui/Button';
import { ModelSelector } from './ModelSelector';
import { ComposerAttachmentList } from './ComposerAttachments';
import { ACCEPT, dtoToItem, useComposerUploads } from './composer/useComposerAttachments';
import { useFileDrop } from './composer/useFileDrop';
import { ComposerNote } from './composer/ComposerNote';

export interface ComposerProps {
  variant?: 'dock' | 'welcome';
}

export function Composer({ variant = 'dock' }: ComposerProps) {
  const chat = useChat();
  const conversations = useConversations();
  const models = useModels();
  const conversationId = chat.conversationId;
  const key = draftKey(conversationId);

  const [text, setText] = useState(() => getDraft(key).text);
  const [items, setItems] = useState(() => getDraft(key).attachments.map(dtoToItem));
  const [localError, setLocalError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [stopping, setStopping] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const noteId = useId();
  const activeLastSentNonce =
    chat.lastSent && chat.lastSent.conversationId === conversationId ? chat.lastSent.nonce : null;
  // Start unhandled so a composer that mounts after adoption still clears the
  // draft that was just sent; a nonce is only marked handled once its effect runs.
  const handledSentNonce = useRef<number | null>(null);

  const selection = models.selectionFor(conversationId);
  const selected = models.findModel(selection);
  const providerUnavailable = selected?.provider.status === 'unavailable';
  const generationActive = Boolean(chat.generation);
  const creatingConversation = conversations.creating && !conversationId;
  const busy = generationActive || chat.sending || submitting || creatingConversation;

  const attachments = useComposerUploads(items, setItems, busy);
  const {
    readyItems,
    uploadingCount,
    hasImages,
    validationErrors,
    setValidationErrors,
    addFiles,
    removeItem,
  } = attachments;
  const { dragging, onDragEnter, onDragOver, onDragLeave, onDrop } = useFileDrop(addFiles, busy);

  const lacksVision = Boolean(hasImages && selected && !selected.model.capabilities.vision);
  const loadingConversation = chat.loadStatus === 'loading';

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
    saveDraft(key, {
      text,
      attachments: readyItems.map((item) => item.dto),
    });
  }, [key, text, readyItems, submitting]);

  // Adopting a newly created conversation (or switching conversations) loads
  // that conversation's draft instead of discarding what was already typed.
  useEffect(() => {
    const draft = getDraft(key);
    setText(draft.text);
    setItems(draft.attachments.map(dtoToItem));
    setValidationErrors([]);
    setLocalError(null);
  }, [key, setValidationErrors]);

  useEffect(() => {
    if (activeLastSentNonce === null) return;
    if (handledSentNonce.current === activeLastSentNonce) return;
    handledSentNonce.current = activeLastSentNonce;
    setText('');
    setItems([]);
    setValidationErrors([]);
    setLocalError(null);
    saveDraft(key, { text: '', attachments: [] });
  }, [activeLastSentNonce, key, setValidationErrors]);

  useLayoutEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    element.style.height = 'auto';
    element.style.height = `${Math.min(element.scrollHeight, 220)}px`;
  }, [text]);

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    if (busy) return;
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
    const readyDtos = readyItems.map((item) => item.dto);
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
        attachmentIds: readyDtos.map((dto) => dto.id),
        attachments: readyDtos,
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
            <EyeOff size={16} strokeWidth={1.8} aria-hidden="true" />
            {selected?.model.name} cannot read images. Choose a vision-capable model to send these
            attachments.
          </p>
        ) : null}

        <ComposerNote
          loadingConversation={loadingConversation}
          models={models}
          providerUnavailable={providerUnavailable}
        />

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

          <div className="composer__row">
            <input
              ref={fileInputRef}
              type="file"
              className="sr-only"
              accept={ACCEPT}
              multiple
              tabIndex={-1}
              onChange={(event) => {
                addFiles(event.target.files ? Array.from(event.target.files) : []);
                event.target.value = '';
              }}
              aria-hidden="true"
            />
            <IconButton
              label="Attach files"
              size="sm"
              className="composer__attach"
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
            >
              <Plus size={16} strokeWidth={1.8} aria-hidden="true" />
            </IconButton>

            <textarea
              ref={textareaRef}
              className="composer__input"
              value={text}
              rows={1}
              maxLength={LIMITS.messageMax}
              placeholder={
                generationActive ? 'Waiting for the response to finish…' : 'Ask anything'
              }
              aria-label="Message"
              aria-describedby={noteId}
              disabled={busy}
              onChange={(event) => onTextChange(event.target.value)}
              onKeyDown={onKeyDown}
              onPaste={onPaste}
            />

            <div className="composer__actions">
              {uploadingCount > 0 ? (
                <span className="composer__uploading">
                  Uploading {uploadingCount} {uploadingCount === 1 ? 'file' : 'files'}…
                </span>
              ) : null}
              <ModelSelector
                conversationId={conversationId}
                disabled={busy}
                hasImageAttachments={hasImages}
              />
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
                  <Square size={16} strokeWidth={2} aria-hidden="true" />
                ) : (
                  <ArrowUp size={16} strokeWidth={2.1} aria-hidden="true" />
                )}
              </Button>
            </div>
          </div>
        </form>

        <p className={cx('composer__hint', !models.error && 'sr-only')} id={noteId}>
          Enter sends, Shift+Enter adds a line.
          {models.error ? (
            <>
              {' '}
              <button type="button" className="text-button" onClick={() => void models.load()}>
                <RefreshCw size={16} strokeWidth={1.8} aria-hidden="true" /> Retry models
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
