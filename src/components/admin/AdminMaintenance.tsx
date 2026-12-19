import { useState } from 'react';
import { DatabaseZap } from 'lucide-react';
import { api } from '../../api/endpoints';
import { useToast } from '../../state/toast';
import { errorMessage } from '../../lib/errors';
import {
  SettingsActionRow,
  SettingsGroup,
  SettingsPanelNote,
  SettingsValueRow,
} from '../settings/SettingsList';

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
    <>
      <SettingsGroup
        title="Conversation index"
        footer="The index is derived and rebuildable. Canonical Markdown is never modified by a rebuild."
      >
        <SettingsActionRow
          label="Rebuild index"
          value={<DatabaseZap size={15} strokeWidth={1.8} aria-hidden="true" />}
          loading={rebuilding}
          onClick={() => void rebuild()}
        />
      </SettingsGroup>

      {result !== null ? (
        <SettingsPanelNote>
          {`Rebuilt the index for ${result} ${result === 1 ? 'conversation' : 'conversations'}.`}
        </SettingsPanelNote>
      ) : null}
      {error ? <SettingsPanelNote tone="error">{error}</SettingsPanelNote> : null}

      <SettingsGroup title="Deployment">
        <SettingsValueRow label="Processes" value="Single process" />
        <SettingsValueRow label="Backups" value="Include attachments" />
        <SettingsValueRow label="Repeats" value="Safe" />
      </SettingsGroup>
      <p className="settings-group__footer settings-group__footer--page">
        Rebuild only from one server process: two processes over the same data directory are not
        supported. Attachments live in the data directory and belong in every backup.
      </p>
    </>
  );
}
