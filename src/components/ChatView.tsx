import { useState } from 'react';
import { AlertTriangle, RefreshCw, Trash2 } from 'lucide-react';
import { useChat } from '../state/chat';
import { useConversations } from '../state/conversations';
import { useNewConversation } from '../state/useNewConversation';
import { useToast } from '../state/toast';
import { errorMessage } from '../lib/errors';
import { cx } from '../lib/cn';
import { ErrorBoundary } from './ErrorBoundary';
import { Composer } from './Composer';
import { Transcript } from './Transcript';
import { Button } from './ui/Button';
import { Modal } from './ui/Modal';
import { Skeleton, SkeletonLines } from './ui/Skeleton';

function ConversationSkeleton() {
  return (
    <div className="transcript-skeleton" aria-busy="true" aria-label="Loading conversation">
      {[0, 1, 2].map((index) => (
        <div
          className={cx('transcript-skeleton__message', index % 2 === 0 && 'is-user')}
          key={index}
        >
          <Skeleton className="skeleton--meta" />
          <SkeletonLines count={index === 1 ? 4 : 2} />
        </div>
      ))}
    </div>
  );
}

function WelcomeView() {
  return (
    <div className="chat-view chat-view--welcome">
      <h1 className="sr-only" id="main-heading" tabIndex={-1}>
        ChatDS
      </h1>
      <div className="chat-welcome">
        <div className="chat-welcome__intro">
          <h2 className="chat-welcome__title">Where should we begin?</h2>
          <p className="chat-welcome__subtitle">
            Ask anything. Your conversations stay on this server.
          </p>
        </div>
        <Composer key="welcome" variant="welcome" />
      </div>
      <p className="chat-welcome__disclaimer">
        ChatDS is self-hosted. Conversations are stored as Markdown on this server.
      </p>
    </div>
  );
}

export function ChatView() {
  const chat = useChat();
  const conversations = useConversations();
  const toast = useToast();
  const { startNew } = useNewConversation();
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const summary = chat.conversationId ? conversations.get(chat.conversationId) : null;
  const title = summary?.title ?? chat.conversation?.title ?? 'ChatDS';
  const malformed = chat.malformed || Boolean(summary?.malformed);
  const hasConversation = Boolean(chat.conversationId);

  const requestDelete = () => {
    setDeleteError(null);
    setDeleteOpen(true);
  };

  const confirmDelete = async () => {
    const id = chat.conversationId;
    if (!id) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await conversations.remove(id);
      chat.clearConversation();
      setDeleteOpen(false);
      toast.notify({ variant: 'success', message: 'Conversation deleted.' });
      window.requestAnimationFrame(() => document.getElementById('main-heading')?.focus());
    } catch (error) {
      setDeleteError(errorMessage(error));
    } finally {
      setDeleting(false);
    }
  };

  if (!hasConversation) {
    return <WelcomeView />;
  }

  if (malformed) {
    return (
      <div className="chat-view">
        <h1 className="sr-only" id="main-heading" tabIndex={-1}>
          {title}
        </h1>
        <div className="chat-error-scroll">
          <div className="chat-error" role="alert">
            <AlertTriangle size={22} strokeWidth={1.7} aria-hidden="true" />
            <h2>This conversation can’t be opened</h2>
            <p>
              The stored Markdown is malformed. ChatDS never rewrites damaged conversations, so this
              one can only be deleted.
            </p>
            <div className="chat-error__actions">
              <Button
                variant="danger"
                leadingIcon={<Trash2 size={16} strokeWidth={1.8} aria-hidden="true" />}
                onClick={requestDelete}
              >
                Delete conversation
              </Button>
            </div>
          </div>
        </div>
        <DeleteConversationDialog
          open={deleteOpen}
          title={title}
          deleting={deleting}
          error={deleteError}
          onClose={() => setDeleteOpen(false)}
          onConfirm={() => void confirmDelete()}
        />
      </div>
    );
  }

  if (chat.loadStatus === 'loading') {
    return (
      <div className="chat-view">
        <h1 className="sr-only" id="main-heading" tabIndex={-1}>
          {title}
        </h1>
        <ConversationSkeleton />
        <Composer key={chat.conversationId ?? 'new'} />
      </div>
    );
  }

  if (chat.loadStatus === 'error') {
    return (
      <div className="chat-view">
        <h1 className="sr-only" id="main-heading" tabIndex={-1}>
          {title}
        </h1>
        <div className="chat-error-scroll">
          <div className="chat-error" role="alert">
            <AlertTriangle size={22} strokeWidth={1.7} aria-hidden="true" />
            <h2>This conversation could not be loaded</h2>
            <p>{chat.error ? errorMessage(chat.error) : 'Try again in a moment.'}</p>
            <div className="chat-error__actions">
              <Button
                variant="primary"
                leadingIcon={<RefreshCw size={16} strokeWidth={1.8} aria-hidden="true" />}
                onClick={chat.reloadConversation}
              >
                Try again
              </Button>
              <Button onClick={() => void startNew()}>New conversation</Button>
              <Button variant="ghost" onClick={requestDelete}>
                Delete conversation
              </Button>
            </div>
          </div>
        </div>
        <DeleteConversationDialog
          open={deleteOpen}
          title={title}
          deleting={deleting}
          error={deleteError}
          onClose={() => setDeleteOpen(false)}
          onConfirm={() => void confirmDelete()}
        />
      </div>
    );
  }

  // An existing but still-empty conversation keeps the centered welcome
  // composer; the first sent message moves the conversation into the transcript.
  if (chat.messages.length === 0 && !chat.generation && !chat.sending) {
    return <WelcomeView />;
  }

  return (
    <div className="chat-view">
      <h1 className="sr-only" id="main-heading" tabIndex={-1}>
        {title}
      </h1>
      <ErrorBoundary
        level="transcript"
        resetKey={chat.conversationId ?? undefined}
        onRetry={chat.reloadConversation}
      >
        <Transcript />
      </ErrorBoundary>
      {chat.streamStatus === 'reconnecting' ? (
        <p className="chat-status-note" aria-live="off">
          <RefreshCw size={13} strokeWidth={1.8} aria-hidden="true" /> Reconnecting to the response…
        </p>
      ) : null}
      <Composer key={chat.conversationId ?? 'new'} />
      <DeleteConversationDialog
        open={deleteOpen}
        title={title}
        deleting={deleting}
        error={deleteError}
        onClose={() => setDeleteOpen(false)}
        onConfirm={() => void confirmDelete()}
      />
    </div>
  );
}

function DeleteConversationDialog({
  open,
  title,
  deleting,
  error,
  onClose,
  onConfirm,
}: {
  open: boolean;
  title: string;
  deleting: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Delete conversation?"
      description={
        <>
          “{title}” and all of its messages and attachments will be permanently deleted. This cannot
          be undone.
        </>
      }
      size="sm"
      footer={
        <div className="modal__actions">
          <Button onClick={onClose} disabled={deleting} data-autofocus>
            Cancel
          </Button>
          <Button variant="danger" loading={deleting} onClick={onConfirm}>
            Delete conversation
          </Button>
        </div>
      }
    >
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : (
        <p className="modal__hint">The conversation is removed from this server.</p>
      )}
    </Modal>
  );
}
