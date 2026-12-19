import { useState } from 'react';
import type { FormEvent } from 'react';
import type { ConversationSummaryDto } from '@shared/api';
import { LIMITS } from '@shared/api';
import {
  AlertTriangle,
  Check,
  ChevronRight,
  LogOut,
  Monitor,
  Moon,
  MoreHorizontal,
  PanelLeft,
  PanelLeftClose,
  Pencil,
  Search,
  Settings,
  Shield,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../state/auth';
import { useChat } from '../state/chat';
import { useConversations } from '../state/conversations';
import { useToast } from '../state/toast';
import { useNewConversation } from '../state/useNewConversation';
import { useTheme } from '../state/theme';
import { cx } from '../lib/cn';
import { errorMessage } from '../lib/errors';

import { navigateToChat, useHashRoute } from '../lib/hashRoute';
import { ErrorBoundary } from './ErrorBoundary';
import { Button, IconButton } from './ui/Button';
import { Menu } from './ui/Menu';
import type { MenuItem } from './ui/Menu';
import { Modal } from './ui/Modal';
import { Skeleton } from './ui/Skeleton';

export interface SidebarContentProps {
  collapsed: boolean;
  onNavigate?: () => void;
  onChangePassword: () => void;
  onToggleSidebar?: () => void;
}

function UserMenu({
  onChangePassword,
  collapsed,
}: {
  onChangePassword: () => void;
  collapsed: boolean;
}) {
  const auth = useAuth();
  const toast = useToast();
  const theme = useTheme();
  if (!auth.user) return null;

  const items: MenuItem[] = [
    {
      id: 'theme-light',
      label: 'Light',
      group: 'Theme',
      icon: <Sun size={15} strokeWidth={1.8} />,
      checked: theme.preference === 'light',
      onSelect: () => theme.setPreference('light'),
    },
    {
      id: 'theme-dark',
      label: 'Dark',
      group: 'Theme',
      icon: <Moon size={15} strokeWidth={1.8} />,
      checked: theme.preference === 'dark',
      onSelect: () => theme.setPreference('dark'),
    },
    {
      id: 'theme-system',
      label: 'System',
      group: 'Theme',
      icon: <Monitor size={15} strokeWidth={1.8} />,
      checked: theme.preference === 'system',
      onSelect: () => theme.setPreference('system'),
    },
    {
      id: 'change-password',
      label: 'Change password',
      group: 'Account',
      onSelect: () => {
        onChangePassword();
      },
    },
    {
      id: 'logout',
      label: 'Log out',
      group: 'Account',
      icon: <LogOut size={15} strokeWidth={1.8} />,
      danger: true,
      onSelect: () => {
        void auth.logout().then(() => toast.notify({ message: 'Signed out.' }));
      },
    },
  ];

  return (
    <Menu
      label={`Settings and account for ${auth.user.username}`}
      sheetTitle="Settings"
      align="end"
      triggerClassName="sidebar__action sidebar__settings"
      items={items}
      trigger={
        <>
          <Settings size={18} strokeWidth={1.8} aria-hidden="true" />
          {!collapsed ? <span className="sidebar__label">Settings &amp; More</span> : null}
          {!collapsed ? (
            <ChevronRight
              className="sidebar__settings-chevron"
              size={15}
              strokeWidth={1.8}
              aria-hidden="true"
            />
          ) : null}
        </>
      }
    />
  );
}

function ConversationList({
  collapsed,
  onNavigate,
  query,
}: {
  collapsed: boolean;
  onNavigate?: () => void;
  query: string;
}) {
  const conversations = useConversations();
  const chat = useChat();
  const toast = useToast();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [renameError, setRenameError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ConversationSummaryDto | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  if (collapsed) return null;

  const needle = query.trim().toLowerCase();
  const visible = needle
    ? conversations.items.filter((conversation) =>
        (conversation.title || 'New conversation').toLowerCase().includes(needle),
      )
    : conversations.items;

  if (conversations.items.length === 0) {
    if (conversations.status === 'loading') {
      return (
        <div className="conversation-list conversation-list--loading" aria-busy="true">
          {[0, 1, 2, 3, 4].map((index) => (
            <Skeleton key={index} className="skeleton--conversation" />
          ))}
        </div>
      );
    }
    if (conversations.status === 'error') {
      return (
        <div className="conversation-list conversation-list--empty">
          <p className="sidebar__empty">Could not load conversations.</p>
          <Button size="sm" onClick={() => void conversations.load()}>
            Try again
          </Button>
        </div>
      );
    }
    return null;
  }

  if (visible.length === 0) {
    return (
      <div className="conversation-list conversation-list--empty">
        <p className="sidebar__empty">No chats match “{query.trim()}”.</p>
      </div>
    );
  }

  const startRename = (conversation: ConversationSummaryDto) => {
    setEditingId(conversation.id);
    setDraftTitle(conversation.title);
    setRenameError(null);
  };

  const cancelRename = () => {
    setEditingId(null);
    setDraftTitle('');
    setRenameError(null);
  };

  const submitRename = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editingId) return;
    const title = draftTitle.trim();
    if (!title) {
      setRenameError('A title is required.');
      return;
    }
    setSaving(true);
    setRenameError(null);
    try {
      await conversations.rename(editingId, title);
      cancelRename();
    } catch (error) {
      setRenameError(errorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const openDelete = (conversation: ConversationSummaryDto) => {
    setDeleteTarget(conversation);
    setDeleteError(null);
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await conversations.remove(deleteTarget.id);
      if (chat.conversationId === deleteTarget.id) {
        chat.clearConversation();
        window.requestAnimationFrame(() => document.getElementById('main-heading')?.focus());
      }
      setDeleteTarget(null);
      toast.notify({ variant: 'success', message: 'Conversation deleted.' });
    } catch (error) {
      setDeleteError(errorMessage(error));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <>
      <ul className="conversation-list" aria-label="Conversations">
        {visible.map((conversation) => {
          const active = chat.conversationId === conversation.id;
          const editing = editingId === conversation.id;
          const label = conversation.title || 'New conversation';
          return (
            <li
              key={conversation.id}
              className={cx(
                'conversation-row',
                active && 'is-active',
                conversation.malformed && 'is-malformed',
              )}
            >
              {editing ? (
                <form
                  className="conversation-rename"
                  onSubmit={(event) => void submitRename(event)}
                >
                  <input
                    className="input conversation-rename__input"
                    value={draftTitle}
                    maxLength={LIMITS.titleMax}
                    aria-label={`Rename ${label}`}
                    autoFocus
                    onChange={(event) => setDraftTitle(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Escape') {
                        event.preventDefault();
                        cancelRename();
                      }
                    }}
                  />
                  <div className="conversation-rename__actions">
                    <IconButton
                      label="Save title"
                      size="sm"
                      type="submit"
                      loading={saving}
                      variant="primary"
                    >
                      <Check size={15} strokeWidth={2} aria-hidden="true" />
                    </IconButton>
                    <IconButton label="Cancel rename" size="sm" onClick={cancelRename}>
                      <X size={15} strokeWidth={2} aria-hidden="true" />
                    </IconButton>
                  </div>
                  {renameError ? (
                    <p className="conversation-rename__error" role="alert">
                      {renameError}
                    </p>
                  ) : null}
                </form>
              ) : (
                <>
                  <button
                    type="button"
                    className="conversation-open"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => {
                      navigateToChat();
                      chat.openConversation(conversation.id);
                      onNavigate?.();
                    }}
                  >
                    <span className="conversation-open__title" title={label}>
                      {label}
                    </span>
                    {conversation.malformed ? (
                      <span className="conversation-open__meta">
                        <span className="conversation-open__flag">
                          <AlertTriangle size={12} strokeWidth={2} aria-hidden="true" />
                          Needs attention
                        </span>
                      </span>
                    ) : null}
                  </button>
                  <div className="conversation-actions">
                    <Menu
                      label={`Actions for ${label}`}
                      sheetTitle={label}
                      align="end"
                      panelWidth={210}
                      triggerClassName="conversation-more"
                      items={[
                        ...(conversation.malformed
                          ? []
                          : [
                              {
                                id: 'rename',
                                label: 'Rename',
                                icon: <Pencil size={15} strokeWidth={1.8} />,
                                onSelect: () => startRename(conversation),
                              },
                            ]),
                        {
                          id: 'delete',
                          label: 'Delete',
                          icon: <Trash2 size={15} strokeWidth={1.8} />,
                          danger: true,
                          onSelect: () => openDelete(conversation),
                        },
                      ]}
                      trigger={<MoreHorizontal size={16} strokeWidth={1.8} aria-hidden="true" />}
                    />
                  </div>
                </>
              )}
            </li>
          );
        })}
      </ul>

      <Modal
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        title="Delete conversation?"
        description={
          deleteTarget
            ? `“${deleteTarget.title || 'New conversation'}” and all of its messages and attachments will be permanently deleted.`
            : undefined
        }
        size="sm"
        footer={
          <div className="modal__actions">
            <Button onClick={() => setDeleteTarget(null)} disabled={deleting} data-autofocus>
              Cancel
            </Button>
            <Button variant="danger" loading={deleting} onClick={() => void confirmDelete()}>
              Delete conversation
            </Button>
          </div>
        }
      >
        {deleteError ? (
          <p className="form-error" role="alert">
            {deleteError}
          </p>
        ) : (
          <p className="modal__hint">This cannot be undone.</p>
        )}
      </Modal>
    </>
  );
}

export function SidebarContent({
  collapsed,
  onNavigate,
  onChangePassword,
  onToggleSidebar,
}: SidebarContentProps) {
  const auth = useAuth();
  const conversations = useConversations();
  const route = useHashRoute();
  const { creating, startNew } = useNewConversation();
  const isAdmin = auth.user?.role === 'admin';
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');

  const closeSearch = () => {
    setSearchOpen(false);
    setQuery('');
  };

  return (
    <div className={cx('sidebar__inner', collapsed && 'sidebar__inner--collapsed')}>
      {onToggleSidebar ? (
        <div className="sidebar__brand">
          <a className="sidebar__brand-link" href="#/" aria-label="ChatDS home">
            <span className="brand-mark" aria-hidden="true">
              C
            </span>
            {!collapsed ? <span className="sidebar__brand-name">ChatDS</span> : null}
          </a>
          <div className="sidebar__brand-actions">
            {onToggleSidebar ? (
              <IconButton
                label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                size="sm"
                className="sidebar__collapse"
                onClick={onToggleSidebar}
              >
                {collapsed ? (
                  <PanelLeft size={17} strokeWidth={1.8} aria-hidden="true" />
                ) : (
                  <PanelLeftClose size={17} strokeWidth={1.8} aria-hidden="true" />
                )}
              </IconButton>
            ) : null}
          </div>
        </div>
      ) : null}

      <nav className="sidebar__nav" aria-label="Primary">
        <Button
          variant="ghost"
          size="md"
          className="sidebar__new"
          leadingIcon={
            <span className="sidebar__new-icon">
              <Pencil size={15} strokeWidth={1.9} aria-hidden="true" />
            </span>
          }
          loading={creating}
          onClick={() => {
            void startNew().then(() => onNavigate?.());
          }}
          aria-label="New chat"
          title="New chat"
          data-autofocus
        >
          {!collapsed ? 'New chat' : null}
        </Button>

        {isAdmin ? (
          <a
            href="#/admin/users"
            className={cx('sidebar__action', route.name === 'admin' && 'is-active')}
            aria-current={route.name === 'admin' ? 'page' : undefined}
            onClick={() => onNavigate?.()}
            title="Administration"
          >
            <Shield size={18} strokeWidth={1.8} aria-hidden="true" />
            {!collapsed ? <span className="sidebar__label">Administration</span> : null}
          </a>
        ) : null}
      </nav>

      <div className="sidebar__section">
        {!collapsed && conversations.items.length > 0 ? (
          <div className="sidebar__section-heading">
            <span>Chats</span>
            <IconButton
              label="Search chats"
              size="sm"
              className="sidebar__section-search"
              aria-expanded={searchOpen}
              aria-controls="sidebar-search"
              onClick={() => {
                if (searchOpen) {
                  closeSearch();
                } else {
                  setSearchOpen(true);
                }
              }}
            >
              <Search size={16} strokeWidth={1.8} aria-hidden="true" />
            </IconButton>
          </div>
        ) : null}

        {searchOpen && !collapsed ? (
          <div className="sidebar__search" id="sidebar-search">
            <Search size={15} strokeWidth={1.8} aria-hidden="true" />
            <input
              autoFocus
              className="sidebar__search-input"
              value={query}
              placeholder="Search chats"
              aria-label="Search conversations"
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') closeSearch();
              }}
            />
            <IconButton label="Close search" size="sm" onClick={closeSearch}>
              <X size={14} strokeWidth={2} aria-hidden="true" />
            </IconButton>
          </div>
        ) : null}

        <ErrorBoundary level="sidebar" onRetry={() => void conversations.load()}>
          <ConversationList collapsed={collapsed} onNavigate={onNavigate} query={query} />
        </ErrorBoundary>
      </div>

      <div className="sidebar__dock">
        <UserMenu collapsed={collapsed} onChangePassword={onChangePassword} />
      </div>
    </div>
  );
}

export function Sidebar({
  collapsed,
  onNavigate,
  onChangePassword,
  onToggleSidebar,
}: SidebarContentProps) {
  return (
    <aside
      id="app-sidebar"
      className={cx('sidebar', collapsed && 'sidebar--collapsed')}
      aria-label="Conversations and account"
    >
      <SidebarContent
        collapsed={collapsed}
        onNavigate={onNavigate}
        onChangePassword={onChangePassword}
        onToggleSidebar={onToggleSidebar}
      />
    </aside>
  );
}
