import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { ArrowDown, MessagesSquare } from 'lucide-react';
import { useChat } from '../state/chat';
import type { ChatMessage } from '../state/chat';
import { cutScrollTo, isNearBottom } from '../lib/scroll';
import { anchorAt, readScrollAnchor, restoreAnchor, writeScrollAnchor } from '../lib/scrollMemory';
import { usePrefersReducedMotion } from '../lib/useMediaQuery';
import { MessageBubble } from './MessageBubble';
import { EmptyState } from './ui/EmptyState';

function messageSignal(messages: ChatMessage[]): number {
  return messages.reduce(
    (total, message) => total + message.content.length + (message.reasoning?.length ?? 0),
    0,
  );
}

export function Transcript() {
  const {
    messages,
    generation,
    turn,
    conversationId,
    loadStatus,
    sending,
    regenerateLast,
    editLast,
  } = useChat();
  const turnActive = Boolean(turn && (generation || sending));
  const reduceMotion = usePrefersReducedMotion();

  const scrollRef = useRef<HTMLElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const focusedConversation = useRef<string | null>(null);
  const pinned = useRef(true);
  const origin = useRef<'user' | 'programmatic'>('programmatic');
  const [showJump, setShowJump] = useState(false);

  const signal = useMemo(() => messageSignal(messages), [messages]);
  const lastUserId = messages.findLastIndex((message) => message.role === 'user');
  const lastReplyId = messages.findLastIndex((message) => message.role === 'assistant');
  const idle = !generation && !sending;
  const onEditLast = useCallback((text: string) => void editLast(text), [editLast]);
  const onRegenerateLast = useCallback(() => void regenerateLast(), [regenerateLast]);
  const turnIndex = turn
    ? messages.findIndex((message) => message.clientKey === turn.clientKey)
    : -1;
  const replyHasContent = useMemo(() => {
    if (turnIndex < 0) return false;
    return messages
      .slice(turnIndex + 1)
      .some(
        (message) =>
          message.role === 'assistant' &&
          (message.content.length > 0 || Boolean(message.reasoning)),
      );
  }, [messages, turnIndex]);

  /* Reset to the bottom when a conversation finishes loading. */
  useLayoutEffect(() => {
    setShowJump(false);
    pinned.current = true;
    origin.current = 'programmatic';
    if (!conversationId || loadStatus !== 'success') return;
    const element = scrollRef.current;
    if (!element) return;
    // A reload resumes where the reader was; a conversation opened fresh has
    // nothing saved and starts at the newest turn.
    const anchor = readScrollAnchor(conversationId);
    if (anchor && restoreAnchor(element, anchor)) {
      // Unpin, or the content effect below pulls the transcript straight to the
      // bottom the moment the newest turn arrives and undoes the restore.
      pinned.current = false;
      return;
    }
    element.scrollTop = element.scrollHeight;
  }, [conversationId, loadStatus]);

  /* A turn the reader just sent is the thing they want to watch: follow it, and
     keep following the reply as it streams.

     Reserving a blank viewport below the turn instead — what this used to do —
     put a slow model's answer below an empty screen, and then snapped the
     transcript up by the reserved height the moment the response settled. */
  useLayoutEffect(() => {
    if (!turn || !turnActive) {
      // A restored place can sit mid-transcript with nothing streaming, and the
      // reader still needs the way back to the newest turn.
      const current = scrollRef.current;
      setShowJump(current ? !isNearBottom(current) : false);
      return;
    }
    pinned.current = true;
    setShowJump(false);
    const element = scrollRef.current;
    if (!element) return;

    origin.current = 'programmatic';
    // The reader is being shown a turn on purpose; the place they had scrolled
    // to describes the transcript before it.
    if (conversationId) writeScrollAnchor(conversationId, null);
    element.scrollTop = element.scrollHeight;
    // The reply may not be laid out yet in this frame; measure again after it is.
    const frame = window.requestAnimationFrame(() => {
      origin.current = 'programmatic';
      cutScrollTo(element, element.scrollHeight);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [turn, turnActive, conversationId]);

  /* New content: follow only while pinned. Otherwise reveal "jump to latest". */
  useLayoutEffect(() => {
    if (!conversationId) return;
    const element = scrollRef.current;
    if (!element) return;
    if (pinned.current) {
      origin.current = 'programmatic';
      element.scrollTop = element.scrollHeight;
    } else if (replyHasContent) {
      setShowJump(true);
    }
  }, [signal, conversationId, replyHasContent]);

  /* Viewport changes must never count as the user scrolling away. */
  useEffect(() => {
    const onResize = () => {
      origin.current = 'programmatic';
    };
    window.addEventListener('resize', onResize);
    window.visualViewport?.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.visualViewport?.removeEventListener('resize', onResize);
    };
  }, []);

  useEffect(() => {
    if (!conversationId || loadStatus !== 'success') return;
    if (focusedConversation.current === conversationId) return;
    focusedConversation.current = conversationId;
    scrollRef.current?.focus({ preventScroll: true });
  }, [conversationId, loadStatus]);

  const markUserIntent = () => {
    origin.current = 'user';
  };

  const onScroll = () => {
    if (origin.current === 'programmatic') return;
    const element = scrollRef.current;
    if (!element) return;
    if (isNearBottom(element)) {
      pinned.current = true;
      setShowJump(false);
      // The bottom is not a place to come back to; it is where the newest turn
      // already is.
      if (conversationId) writeScrollAnchor(conversationId, null);
      return;
    }
    pinned.current = false;
    if (!conversationId) return;
    const anchor = anchorAt(element);
    if (anchor) writeScrollAnchor(conversationId, anchor);
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (
      event.key === 'ArrowUp' ||
      event.key === 'ArrowDown' ||
      event.key === 'PageUp' ||
      event.key === 'PageDown' ||
      event.key === 'Home' ||
      event.key === 'End' ||
      event.key === ' '
    ) {
      markUserIntent();
    }
  };

  const jumpToLatest = () => {
    const element = scrollRef.current;
    if (!element) return;
    pinned.current = true;
    setShowJump(false);
    origin.current = 'programmatic';
    element.scrollTo({
      top: element.scrollHeight,
      behavior: reduceMotion ? 'auto' : 'smooth',
    });
  };

  return (
    <div className="transcript-shell">
      <section
        ref={scrollRef}
        className="transcript"
        tabIndex={0}
        aria-label="Conversation transcript"
        aria-busy={loadStatus === 'loading' || Boolean(generation)}
        onScroll={onScroll}
        onWheel={markUserIntent}
        onTouchStart={markUserIntent}
        onPointerDown={markUserIntent}
        onKeyDown={onKeyDown}
      >
        <div className="transcript__content" ref={contentRef}>
          {messages.length === 0 ? (
            <EmptyState
              compact
              icon={<MessagesSquare size={22} strokeWidth={1.6} aria-hidden="true" />}
              title="Start the conversation"
              description="Send a message below. Markdown, tables, and code blocks are supported."
            />
          ) : (
            messages.map((message, index) => (
              <MessageBubble
                key={message.clientKey}
                message={message}
                onEdit={idle && index === lastUserId ? onEditLast : undefined}
                onRegenerate={
                  index === lastReplyId && index > lastUserId ? onRegenerateLast : undefined
                }
                canRegenerate={idle && !message.streaming}
              />
            ))
          )}
        </div>
      </section>
      {showJump ? (
        <button type="button" className="jump-latest" onClick={jumpToLatest}>
          <ArrowDown size={16} strokeWidth={1.8} aria-hidden="true" />
          Jump to latest
        </button>
      ) : null}
    </div>
  );
}
