import { useEffect, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import type { MessageStatus } from '@shared/api';
import type { ChatMessage } from '../state/chat';
import { useToast } from '../state/toast';
import { copyText } from '../lib/copyText';
import { cx } from '../lib/cn';
import { Badge } from './ui/Badge';
import { Markdown } from './Markdown';
import { MessageAttachments } from './MessageAttachments';
import { Reasoning } from './Reasoning';

const STATUS_LABEL: Record<Exclude<MessageStatus, 'complete'>, string> = {
  cancelled: 'Cancelled',
  failed: 'Failed',
  timed_out: 'Timed out',
  interrupted: 'Interrupted',
};

function statusBadge(message: ChatMessage) {
  if (message.streaming) {
    return (
      <Badge tone="accent" className="message__status-badge">
        Responding
      </Badge>
    );
  }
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

export function MessageBubble({ message }: { message: ChatMessage }) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);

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

  return (
    <article
      className={cx(
        'message',
        `message--${message.role}`,
        message.optimistic && 'message--optimistic',
        message.streaming && 'message--streaming',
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

      {message.role === 'user' ? (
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

      <div className="message__actions">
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
      </div>
    </article>
  );
}
