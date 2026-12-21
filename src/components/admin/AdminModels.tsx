import { useState } from 'react';
import type { AdminSettingsDto, ModelsResponseDto } from '@shared/api';
import { LIMITS } from '@shared/api';
import { RefreshCw } from 'lucide-react';
import { api } from '../../api/endpoints';
import { useResource } from '../../lib/useResource';
import { useModels } from '../../state/models';
import { useToast } from '../../state/toast';
import { errorMessage } from '../../lib/errors';
import { formatNumber } from '../../lib/format';
import { AdminError, AdminLoading } from './AdminShared';
import {
  SettingsActionRow,
  SettingsGroup,
  SettingsPanelNote,
  SettingsToggleRow,
} from '../settings/SettingsList';

export function AdminModels() {
  const toast = useToast();
  const modelsContext = useModels();
  const models = useResource<ModelsResponseDto>('/api/models');
  const settings = useResource<AdminSettingsDto>('/api/admin/settings');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const hidden = settings.data?.hiddenModels ?? [];

  const reloadAll = () => {
    models.reload();
    settings.reload();
    void modelsContext.load();
  };

  const toggleHidden = async (modelKey: string, hide: boolean) => {
    if (!settings.data) return;
    const next = hide
      ? Array.from(new Set([...settings.data.hiddenModels, modelKey]))
      : settings.data.hiddenModels.filter((id) => id !== modelKey);

    if (next.length > LIMITS.maxHiddenModels) {
      toast.notify({
        variant: 'error',
        message: `At most ${LIMITS.maxHiddenModels} models can be hidden.`,
      });
      return;
    }

    setBusyKey(modelKey);
    try {
      await api.updateAdminSettings({ hiddenModels: next });
      toast.notify({
        variant: 'success',
        message: hide ? 'Model hidden.' : 'Model shown.',
      });
      reloadAll();
    } catch (error) {
      toast.notify({
        variant: 'error',
        title: hide ? 'Could not hide model' : 'Could not show model',
        message: errorMessage(error),
      });
    } finally {
      setBusyKey(null);
    }
  };

  const loading =
    (models.status === 'loading' && !models.data) ||
    (settings.status === 'loading' && !settings.data);
  const fatalError =
    (!models.data ? models.error : null) ?? (!settings.data ? settings.error : null);
  const providers = models.data?.providers ?? [];

  if (loading) return <AdminLoading label="Loading models" />;
  if (fatalError) {
    return (
      <AdminError
        error={fatalError}
        onRetry={() => {
          models.reload();
          settings.reload();
        }}
      />
    );
  }

  return (
    <>
      {providers.length === 0 ? (
        <SettingsPanelNote>No providers are configured, so there are no models.</SettingsPanelNote>
      ) : (
        providers.map((provider) => (
          <SettingsGroup key={provider.id}>
            <div className="settings-row settings-row--muted">{provider.name}</div>
            {provider.status === 'stale' || provider.stale ? (
              <div className="settings-row settings-row--muted">
                This list is stale. Refresh it to see the current models.
              </div>
            ) : null}
            {provider.models.length === 0 ? (
              <div className="settings-row settings-row--muted">No models in this provider.</div>
            ) : (
              provider.models.map((model) => {
                const modelKey = `${provider.id}/${model.id}`;
                const isHidden = hidden.includes(modelKey);
                const facts = [
                  model.id !== model.name ? model.id : null,
                  model.contextTokens ? `${formatNumber(model.contextTokens)} tokens` : null,
                  model.capabilities.vision ? 'Vision' : null,
                  model.capabilities.reasoning ? 'Reasoning' : null,
                ]
                  .filter(Boolean)
                  .join(' · ');
                return (
                  <SettingsToggleRow
                    key={model.id}
                    label={model.name}
                    controlLabel={`Show ${model.name}`}
                    hint={facts || undefined}
                    checked={!isHidden}
                    disabled={busyKey === modelKey}
                    onChange={(checked) => void toggleHidden(modelKey, !checked)}
                  />
                );
              })
            )}
          </SettingsGroup>
        ))
      )}

      <SettingsGroup>
        <SettingsActionRow
          label="Refresh model lists"
          icon={
            <RefreshCw
              className="settings-row__icon"
              size={16}
              strokeWidth={1.8}
              aria-hidden="true"
            />
          }
          onClick={reloadAll}
        />
      </SettingsGroup>
    </>
  );
}
