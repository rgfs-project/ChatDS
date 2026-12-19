import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowUp, CornerDownLeft, MessageSquare, Plus, Search } from 'lucide-react';
import { cx } from '../lib/cn';
import { useFocusTrap } from '../lib/useFocusTrap';
import { usePresence } from '../lib/usePresence';
import { useChat } from '../state/chat';
import { useConversations } from '../state/conversations';
import { useNewConversation } from '../state/useNewConversation';

interface PaletteItem {
  id: string;
  group: 'chats' | 'actions';
  label: string;
  hint?: string;
  run: () => void;
}

const MAX_CHAT_RESULTS = 8;

/**
 * Spotlight-style command palette over the conversation list: one floating
 * field, grouped results, arrow keys to move and Enter to open.
 */
export function SearchPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const chat = useChat();
  const conversations = useConversations();
  const { startNew } = useNewConversation();
  const panelRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const { mounted, closing } = usePresence(open);
  const listId = useId();
  const optionId = (index: number) => `${listId}-option-${index}`;

  useFocusTrap(panelRef, open && mounted, onClose);

  useEffect(() => {
    if (open) return;
    setQuery('');
    setActiveIndex(0);
  }, [open]);

  const needle = query.trim().toLowerCase();

  const items = useMemo<PaletteItem[]>(() => {
    const matches = conversations.items
      .filter(
        (conversation) =>
          needle === '' ||
          (conversation.title || 'New conversation').toLowerCase().includes(needle),
      )
      .slice(0, MAX_CHAT_RESULTS)
      .map<PaletteItem>((conversation) => ({
        id: `chat:${conversation.id}`,
        group: 'chats',
        label: conversation.title || 'New conversation',
        hint:
          conversation.messageCount !== undefined && conversation.messageCount > 0
            ? `${conversation.messageCount} messages`
            : undefined,
        run: () => {
          onClose();
          chat.openConversation(conversation.id);
        },
      }));

    const actions: PaletteItem[] = [];
    if (needle === '' || 'new chat'.includes(needle)) {
      actions.push({
        id: 'action:new',
        group: 'actions',
        label: 'New chat',
        run: () => {
          onClose();
          startNew();
        },
      });
    }

    return [...matches, ...actions];
  }, [chat, conversations.items, needle, onClose, startNew]);

  const indexOf = useMemo(() => new Map(items.map((item, index) => [item.id, index])), [items]);

  useEffect(() => {
    setActiveIndex((current) =>
      current > items.length - 1 ? Math.max(0, items.length - 1) : current,
    );
  }, [items.length]);

  if (!mounted || typeof document === 'undefined') return null;

  const active = items[activeIndex];

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (items.length === 0) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActiveIndex((current) => (current + step + items.length) % items.length);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      active?.run();
    }
  };

  const status =
    needle === ''
      ? `${items.length} ${items.length === 1 ? 'result' : 'results'}.`
      : items.length === 0
        ? `No chats match “${query.trim()}”.`
        : `${items.length} ${items.length === 1 ? 'result' : 'results'} for “${query.trim()}”.`;

  const renderRow = (item: PaletteItem) => {
    const index = indexOf.get(item.id) ?? 0;
    const Icon = item.group === 'actions' ? Plus : MessageSquare;
    return (
      <div
        key={item.id}
        id={optionId(index)}
        role="option"
        aria-selected={index === activeIndex}
        className={cx('palette__row', index === activeIndex && 'is-active')}
        onMouseMove={() => setActiveIndex(index)}
        onClick={() => item.run()}
      >
        <Icon className="palette__row-icon" size={17} strokeWidth={1.7} aria-hidden="true" />
        <span className="palette__row-label">{item.label}</span>
        {item.hint ? <span className="palette__row-hint">{item.hint}</span> : null}
      </div>
    );
  };

  const groups: Array<{ id: PaletteItem['group']; label: string }> = [
    { id: 'chats', label: 'Chats' },
    { id: 'actions', label: 'Actions' },
  ];

  return createPortal(
    <div
      className={cx('palette-backdrop', closing && 'is-closing')}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        className={cx('palette', closing && 'is-closing')}
        role="dialog"
        aria-modal="true"
        aria-label="Search chats"
        tabIndex={-1}
      >
        <div className="palette__field">
          <Search className="palette__field-icon" size={19} strokeWidth={1.7} aria-hidden="true" />
          <input
            className="palette__input"
            value={query}
            placeholder="Search chats"
            aria-label="Search chats"
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={active ? optionId(activeIndex) : undefined}
            autoComplete="off"
            spellCheck={false}
            data-autofocus
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={onKeyDown}
          />
        </div>

        <div className="palette__results" role="listbox" id={listId} aria-label="Results">
          {items.length === 0 ? (
            <p className="palette__empty">No chats match “{query.trim()}”.</p>
          ) : (
            groups.map((group) => {
              const rows = items.filter((item) => item.group === group.id);
              if (rows.length === 0) return null;
              return (
                <div
                  className="palette__group"
                  role="group"
                  aria-label={group.label}
                  key={group.id}
                >
                  <p className="palette__group-label">{group.label}</p>
                  {rows.map(renderRow)}
                </div>
              );
            })
          )}
        </div>

        <div className="palette__footer">
          <span className="palette__hint">
            <kbd>
              <ArrowUp size={11} strokeWidth={2.1} aria-hidden="true" />
            </kbd>
            <kbd>
              <ArrowDown size={11} strokeWidth={2.1} aria-hidden="true" />
            </kbd>{' '}
            to navigate
          </span>
          <span className="palette__hint">
            <kbd>
              <CornerDownLeft size={11} strokeWidth={2.1} aria-hidden="true" />
            </kbd>{' '}
            to open
          </span>
          <span className="palette__hint">
            <kbd>esc</kbd> to close
          </span>
        </div>

        <p className="sr-only" role="status">
          {status}
        </p>
      </div>
    </div>,
    document.body,
  );
}
