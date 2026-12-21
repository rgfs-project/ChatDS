import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { ArrowDown, MessagesSquare } from 'lucide-react';
import { useChat } from '../state/chat';
import type { ChatMessage } from '../state/chat';
import { computeSpacerHeight, isNearBottom } from '../lib/scroll';
import { anchorAt, readScrollAnchor, restoreAnchor, writeScrollAnchor } from '../lib/scrollMemory';
import { usePrefersReducedMotion } from '../lib/useMediaQuery';
import { MessageBubble } from './MessageBubble';
import { EmptyState } from './ui/EmptyState';

function findByClientKey(root: HTMLElement, key: string): HTMLElement | null {
  const nodes = root.querySelectorAll<HTMLElement>('[data-client-key]');
  for (const node of nodes) {
    if (node.dataset.clientKey === key) return node;
  }
  return null;
}

function replyAfter(root: HTMLElement, user: HTMLElement): HTMLElement | null {
  const nodes = root.querySelectorAll<HTMLElement>('[data-role="assistant"]');
  let found: HTMLElement | null = null;
  for (const node of nodes) {
    if (user.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) found = node;
  }
  return found;
}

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
  const pushedTurn = useRef<string | null>(null);
  const [showJump, setShowJump] = useState(false);
  // The spacer exists only for the live turn: once the response settles, the
  // transcript returns to normal flow instead of keeping a blank viewport.
  const [spacer, setSpacer] = useState(0);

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
  const replyKey = generation?.assistantMessageId ?? null;

  /* Reset to the bottom when a conversation finishes loading. */
  useLayoutEffect(() => {
    setShowJump(false);
    setSpacer(0);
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

  /* Push the new user message to the top of the transcript and reserve space
     below the last turn so the view stays put while the reply streams. The
     reply itself is never followed: it keeps growing below the fold, and
     "Jump to latest" is the way down to it. */
  useLayoutEffect(() => {
    if (!turn || !turnActive) {
      setSpacer(0);
      // A restored place can sit mid-transcript with nothing streaming, and the
      // reader still needs the way back to the newest turn.
      const current = scrollRef.current;
      setShowJump(current ? !isNearBottom(current) : false);
      return;
    }
    pinned.current = false;
    setShowJump(false);
    const element = scrollRef.current;
    if (!element) return;

    const userElement = findByClientKey(element, turn.clientKey);
    const replyElement = userElement ? replyAfter(element, userElement) : null;
    setSpacer(
      computeSpacerHeight(
        element.clientHeight,
        userElement?.getBoundingClientRect().height ?? 0,
        replyElement?.getBoundingClientRect().height ?? 0,
      ),
    );

    // The reader is being shown a turn on purpose; the place they had scrolled
    // to describes the transcript before it.
    if (conversationId) writeScrollAnchor(conversationId, null);
  }, [turn, turnActive, conversationId]);

  /* The push itself waits for the spacer to be in the DOM: the scroll needs the
     room it reserves, and a scroll issued before that commit is clamped to the
     old maximum. Runs once per turn, as soon as the room exists. */
  useLayoutEffect(() => {
    if (!turn || !turnActive) return;
    if (pushedTurn.current === turn.clientKey) return;
    const element = scrollRef.current;
    if (!element) return;
    const user = findByClientKey(element, turn.clientKey);
    if (!user) return;
    const top =
      user.getBoundingClientRect().top -
      element.getBoundingClientRect().top +
      element.scrollTop -
      12;
    if (element.scrollHeight - element.clientHeight < Math.max(0, top)) return;
    pushedTurn.current = turn.clientKey;
    origin.current = 'programmatic';
    element.scrollTo({
      top: Math.max(0, top),
      behavior: reduceMotion ? 'auto' : 'smooth',
    });
  }, [turn, turnActive, spacer, reduceMotion]);

  /* Keep the spacer maths current as the reply (and an open reasoning block)
     changes height. Recomputing the spacer never moves the scroll position. */
  useLayoutEffect(() => {
    if (!turn || !turnActive) {
      setSpacer(0);
      return;
    }
    const element = scrollRef.current;
    if (!element) return;

    const recompute = () => {
      const userElement = findByClientKey(element, turn.clientKey);
      const replyElement = userElement ? replyAfter(element, userElement) : null;
      setSpacer(
        computeSpacerHeight(
          element.clientHeight,
          userElement?.getBoundingClientRect().height ?? 0,
          replyElement?.getBoundingClientRect().height ?? 0,
        ),
      );
    };
    recompute();

    const observer = new ResizeObserver(recompute);
    const userElement = findByClientKey(element, turn.clientKey);
    const replyElement = userElement ? replyAfter(element, userElement) : null;
    if (userElement) observer.observe(userElement);
    if (replyElement) observer.observe(replyElement);
    observer.observe(element);
    return () => observer.disconnect();
  }, [turn, turnActive, replyKey, conversationId]);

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
          <div className="turn-spacer" style={{ height: `${spacer}px` }} aria-hidden="true" />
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
