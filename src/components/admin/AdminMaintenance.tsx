import { useState } from 'react';
import { DatabaseZap, RefreshCw } from 'lucide-react';
import { api } from '../../api/endpoints';
import { useToast } from '../../state/toast';
import { errorMessage } from '../../lib/errors';
import { AdminSection } from './AdminShared';
import { Button } from '../ui/Button';

export function AdminMaintenance() {
  const toast = useToast();
  const [rebuilding, setRebuilding] = useState(false);
  const [result, setResult] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const rebuild = async () => {
    setRebuilding(true);
    setError(null);
    setResult(null);
    try {
      const response = await api.rebuildIndex();
      setResult(response.rebuilt);
      toast.notify({ variant: 'success', message: 'Conversation index rebuilt.' });
    } catch (requestError) {
      setError(errorMessage(requestError));
    } finally {
      setRebuilding(false);
    }
  };

  return (
    <AdminSection
      title="Maintenance"
      description="The conversation index is derived and rebuildable. Canonical Markdown is never modified by a rebuild."
    >
      <div className="admin-maintenance">
        <div>
          <h3>Rebuild conversation index</h3>
          <p>
            Rebuilds the derived index from every user&apos;s canonical Markdown files. Use this
            after restoring a backup or if the conversation list looks out of date.
          </p>
        </div>
        <Button
          variant="primary"
          leadingIcon={<DatabaseZap size={16} strokeWidth={1.8} aria-hidden="true" />}
          loading={rebuilding}
          onClick={() => void rebuild()}
        >
          Rebuild index
        </Button>
      </div>

      {result !== null ? (
        <p className="admin-result" role="status">
          <RefreshCw size={15} strokeWidth={1.8} aria-hidden="true" />
          Rebuilt the index for {result} {result === 1 ? 'conversation' : 'conversations'}.
        </p>
      ) : null}
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}

      <div className="admin-note">
        <h3>Notes</h3>
        <ul>
          <li>
            Single-process deployments only. Do not run two server processes over the same data
            directory.
          </li>
          <li>Attachments are part of the data directory and should be included in backups.</li>
          <li>Rebuilding is safe to repeat; it does not change stored messages.</li>
        </ul>
      </div>
    </AdminSection>
  );
}
