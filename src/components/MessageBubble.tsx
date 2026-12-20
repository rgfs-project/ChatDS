import { memo, useEffect, useRef, useState } from 'react';
import { Check, Copy, Pencil, RotateCcw } from 'lucide-react';
import type { MessageStatus } from '@shared/api';
import type { ChatMessage } from '../state/chat';
import { useToast } from '../state/toast';
import { copyText } from '../lib/copyText';
import { cx } from '../lib/cn';
import { Badge } from './ui/Badge';
import { Markdown } from './Markdown';
import { MessageAttachments } from './MessageAttachments';
import { Reasoning } from './Reasoning';
import { ToolActivity } from './ToolActivity';

const STATUS_LABEL: Record<Exclude<MessageStatus, 'complete'>, string> = {
  cancelled: 'Cancelled',
  failed: 'Failed',
  timed_out: 'Timed out',
  interrupted: 'Interrupted',
};

function statusBadge(message: ChatMessage) {
  if (message.streaming) return null;
  if (message.status && message.status !== 'complete') {
    const label = STATUS_LABEL[message.status];
    const danger = message.status !== 'cancelled';
    return (
      <Badge tone={danger ? 'danger' : 'neutral'} className="message__status-badge">
        {label}
      </Badge>
    );
  }
  return null;
}

interface MessageBubbleProps {
  message: ChatMessage;
  canRegenerate?: boolean;
  onRegenerate?: () => void;
  onEdit?: (content: string) => void;
}

export const MessageBubble = memo(function MessageBubble({
  message,
  canRegenerate = false,
  onRegenerate,
  onEdit,
}: MessageBubbleProps) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const draftRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (draft === null) return;
    const field = draftRef.current;
    if (!field) return;
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  }, [draft]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const onCopy = async () => {
    if (!message.content) return;
    try {
      await copyText(message.content);
      setCopied(true);
    } catch {
      toast.notify({ variant: 'error', message: 'Could not copy this message.' });
    }
  };

  const meta = statusBadge(message);
  const modelLine =
    message.provider || message.model
      ? [message.provider, message.model].filter(Boolean).join(' · ')
      : null;
  const editing = message.role === 'user' && draft !== null;

  const submitEdit = () => {
    const text = (draft ?? '').trim();
    if (!text) return;
    setDraft(null);
    onEdit?.(text);
  };

  return (
    <article
      className={cx(
        'message',
        `message--${message.role}`,
        message.optimistic && 'message--optimistic',
        message.streaming && 'message--streaming',
        editing && 'message--editing',
      )}
      id={`message-${message.clientKey}`}
      data-client-key={message.clientKey}
      data-role={message.role}
      aria-label={
        message.role === 'user'
          ? 'Your message'
          : message.role === 'assistant'
            ? 'Assistant message'
            : 'System message'
      }
    >
      {message.role === 'assistant' ? (
        <div className="message__meta">
          {meta}
          {modelLine ? <span className="message__model">{modelLine}</span> : null}
        </div>
      ) : null}

      {message.role === 'system' ? <div className="message__system-label">System</div> : null}

      <MessageAttachments attachments={message.attachments} />

      {message.role === 'assistant' && message.reasoning ? (
        <Reasoning
          reasoning={message.reasoning}
          streaming={Boolean(message.streaming)}
          hasAnswer={message.content.length > 0}
          thoughtMs={message.thoughtMs ?? null}
        />
      ) : null}

      {message.role === 'assistant' ? <ToolActivity tools={message.tools} /> : null}

      {editing ? (
        <form
          className="message__edit"
          onSubmit={(event) => {
            event.preventDefault();
            submitEdit();
          }}
        >
          <textarea
            ref={draftRef}
            className="message__edit-input"
            value={draft}
            rows={Math.min(10, Math.max(2, draft.split('\n').length))}
            aria-label="Edit your message"
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setDraft(null);
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) submitEdit();
            }}
          />
          <div className="message__edit-actions">
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setDraft(null)}>
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn--primary btn--sm"
              disabled={!draft.trim() || draft === message.content}
            >
              Save
            </button>
          </div>
        </form>
      ) : message.role === 'user' ? (
        message.content ? (
          <div className="message__bubble">
            <Markdown content={message.content} />
          </div>
        ) : null
      ) : (
        <div className="message__content">
          <Markdown content={message.content} />
          {message.streaming && !message.content && !message.reasoning ? (
            <p className="message__waiting">Responding…</p>
          ) : null}
        </div>
      )}

      {message.generationError ? (
        <p className="message__error" role="note">
          {message.generationError}
        </p>
      ) : null}

      {message.optimistic ? <span className="message__sending">Sending…</span> : null}

      {editing ? null : (
        <div className="message__actions">
          {onEdit ? (
            <button
              type="button"
              className="message__action"
              onClick={() => setDraft(message.content)}
              aria-label="Edit message"
              title="Edit message"
            >
              <Pencil size={16} strokeWidth={1.8} aria-hidden="true" />
            </button>
          ) : null}
          <button
            type="button"
            className="message__action"
            onClick={() => void onCopy()}
            disabled={!message.content}
            aria-label={copied ? 'Message copied' : 'Copy message'}
            title={copied ? 'Copied' : 'Copy message'}
          >
            {copied ? (
              <Check size={16} strokeWidth={2} aria-hidden="true" />
            ) : (
              <Copy size={16} strokeWidth={1.8} aria-hidden="true" />
            )}
          </button>
          {onRegenerate ? (
            <button
              type="button"
              className="message__action"
              onClick={onRegenerate}
              disabled={!canRegenerate}
              aria-label="Regenerate reply"
              title="Regenerate reply"
            >
              <RotateCcw size={16} strokeWidth={1.8} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      )}
    </article>
  );
});
