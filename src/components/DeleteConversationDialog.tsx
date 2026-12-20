import { Button } from './ui/Button';
import { Modal } from './ui/Modal';

export interface DeleteConversationDialogProps {
  open: boolean;
  title: string;
  deleting: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: () => void;
}

/**
 * One confirmation for every place a conversation can be deleted from: the row
 * menu, the title bar and a problem pane all ask the same question in the same
 * words, so the destructive path never depends on where it was started.
 */
export function DeleteConversationDialog({
  open,
  title,
  deleting,
  error,
  onClose,
  onConfirm,
}: DeleteConversationDialogProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Delete conversation?"
      description={
        <>
          “{title || 'New conversation'}” and all of its messages and attachments will be
          permanently deleted. This cannot be undone.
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
      ) : null}
    </Modal>
  );
}
