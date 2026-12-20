import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import { MoreHorizontal, Pencil, Trash2 } from 'lucide-react';
import { LIMITS } from '@shared/api';
import { useChat } from '../state/chat';
import { useConversations } from '../state/conversations';
import { useToast } from '../state/toast';
import { errorMessage } from '../lib/errors';
import { DeleteConversationDialog } from './DeleteConversationDialog';
import { Button } from './ui/Button';
import { Menu } from './ui/Menu';
import { Modal } from './ui/Modal';

/**
 * The row across the top of the pane: the conversation's name on the pane's own
 * axis and its actions beside it, so the chat still has a handle on itself with
 * the sidebar collapsed. The words are an echo of the page heading, which is
 * what a screen reader reads out, so the visible copy stays out of the tree.
 */
export function TitleBar() {
  const chat = useChat();
  const conversations = useConversations();
  const toast = useToast();
  const formId = useId();
  const conversationId = chat.conversationId;
  const summary = conversationId ? conversations.get(conversationId) : null;
  const title = summary?.title ?? chat.conversation?.title ?? '';
  const [renameOpen, setRenameOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [renameError, setRenameError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const openRename = () => {
    setDraft(title);
    setRenameError(null);
    setRenameOpen(true);
  };

  const openDelete = () => {
    setDeleteError(null);
    setDeleteOpen(true);
  };

  const submitRename = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!conversationId) return;
    const next = draft.trim();
    if (!next) {
      setRenameError('A title is required.');
      return;
    }
    setSaving(true);
    setRenameError(null);
    try {
      await conversations.rename(conversationId, next);
      setRenameOpen(false);
    } catch (error) {
      setRenameError(errorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!conversationId) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await conversations.remove(conversationId);
      if (chat.conversationId === conversationId) chat.clearConversation();
      setDeleteOpen(false);
      toast.notify({ variant: 'success', message: 'Conversation deleted.' });
      window.requestAnimationFrame(() => document.getElementById('main-heading')?.focus());
    } catch (error) {
      setDeleteError(errorMessage(error));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="titlebar">
      <p className="titlebar__title" aria-hidden="true">
        {title}
      </p>
      {conversationId ? (
        <Menu
          label="Conversation menu"
          align="end"
          panelWidth={200}
          triggerClassName="titlebar__more"
          items={[
            {
              id: 'rename',
              label: 'Rename',
              icon: <Pencil size={16} strokeWidth={1.8} />,
              onSelect: openRename,
            },
            {
              id: 'delete',
              label: 'Delete',
              icon: <Trash2 size={16} strokeWidth={1.8} />,
              danger: true,
              onSelect: openDelete,
            },
          ]}
          trigger={<MoreHorizontal size={16} strokeWidth={1.8} aria-hidden="true" />}
        />
      ) : null}

      <Modal
        open={renameOpen}
        onClose={() => setRenameOpen(false)}
        title="Rename conversation"
        size="sm"
        footer={
          <div className="modal__actions">
            <Button onClick={() => setRenameOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" form={formId} loading={saving}>
              Save
            </Button>
          </div>
        }
      >
        <form
          id={formId}
          className="titlebar__rename"
          onSubmit={(event) => void submitRename(event)}
        >
          <label className="field">
            <span className="field__label">Title</span>
            <input
              className="input"
              value={draft}
              maxLength={LIMITS.titleMax}
              data-autofocus
              onChange={(event) => setDraft(event.target.value)}
            />
          </label>
          {renameError ? (
            <p className="form-error" role="alert">
              {renameError}
            </p>
          ) : null}
        </form>
      </Modal>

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
