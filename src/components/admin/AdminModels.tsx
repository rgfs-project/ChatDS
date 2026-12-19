import { useState } from 'react';
import type { AdminSettingsDto, ModelsResponseDto } from '@shared/api';
import { LIMITS } from '@shared/api';
import { Eye, EyeOff, RefreshCw } from 'lucide-react';
import { api } from '../../api/endpoints';
import { useResource } from '../../lib/useResource';
import { useModels } from '../../state/models';
import { useToast } from '../../state/toast';
import { errorMessage } from '../../lib/errors';
import { formatNumber } from '../../lib/format';
import { AdminError, AdminLoading, AdminSection } from './AdminShared';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';

export function AdminModels() {
  const toast = useToast();
  const modelsContext = useModels();
  const models = useResource<ModelsResponseDto>('/api/models');
  const settings = useResource<AdminSettingsDto>('/api/admin/settings');
  const [busyId, setBusyId] = useState<string | null>(null);
  const hidden = settings.data?.hiddenModels ?? [];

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

    setBusyId(modelKey);
    try {
      await api.updateAdminSettings({ hiddenModels: next });
      toast.notify({
        variant: 'success',
        message: hide ? 'Model hidden.' : 'Model shown.',
      });
      settings.reload();
      models.reload();
      void modelsContext.load();
    } catch (error) {
      toast.notify({
        variant: 'error',
        title: hide ? 'Could not hide model' : 'Could not show model',
        message: errorMessage(error),
      });
    } finally {
      setBusyId(null);
    }
  };

  const loading =
    (models.status === 'loading' && !models.data) ||
    (settings.status === 'loading' && !settings.data);
  const fatalError =
    (!models.data ? models.error : null) ?? (!settings.data ? settings.error : null);

  return (
    <AdminSection
      title="Models"
      description="Hide models from the composer for everyone. A hidden model is stored as provider/model."
      actions={
        <Button
          size="sm"
          leadingIcon={<RefreshCw size={15} strokeWidth={1.8} aria-hidden="true" />}
          onClick={() => {
            models.reload();
            settings.reload();
            void modelsContext.load();
          }}
        >
          Refresh
        </Button>
      }
    >
      {loading ? (
        <AdminLoading label="Loading models" />
      ) : fatalError ? (
        <AdminError
          error={fatalError}
          onRetry={() => {
            models.reload();
            settings.reload();
          }}
        />
      ) : (
        <>
          {hidden.length > 0 ? (
            <div className="admin-hidden-models">
              <h3>Hidden models</h3>
              <p className="admin-inline-note">
                Hidden provider/model keys. Unhide one to make it available in the composer again.
              </p>
              <ul className="admin-chip-list">
                {hidden.map((id) => (
                  <li key={id} className="admin-chip">
                    <code>{id}</code>
                    <Button
                      size="sm"
                      variant="ghost"
                      loading={busyId === id}
                      onClick={() => void toggleHidden(id, false)}
                    >
                      Unhide
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {(models.data?.providers.length ?? 0) === 0 ? (
            <p className="admin-empty">No providers are configured, so there are no models.</p>
          ) : (
            <div className="admin-model-groups">
              {models.data?.providers.map((provider) => (
                <section className="admin-model-group" key={provider.id}>
                  <header className="admin-model-group__header">
                    <h3>{provider.name}</h3>
                    <span className="admin-model-group__meta">
                      {provider.status === 'stale' || provider.stale ? (
                        <Badge tone="warning">Stale list</Badge>
                      ) : null}
                      {provider.status === 'unavailable' ? (
                        <Badge tone="danger">Unavailable</Badge>
                      ) : null}
                      <span>{provider.models.length} models</span>
                    </span>
                  </header>
                  {provider.models.length === 0 ? (
                    <p className="admin-empty admin-empty--inline">No models in this provider.</p>
                  ) : (
                    <ul className="admin-model-list">
                      {provider.models.map((model) => {
                        const modelKey = `${provider.id}/${model.id}`;
                        const isHidden = hidden.includes(modelKey);
                        return (
                          <li className="admin-model-row" key={model.id}>
                            <div className="admin-model-row__name">
                              <span>{model.name}</span>
                              <code>{model.id}</code>
                            </div>
                            <div className="admin-model-row__facts">
                              <span>
                                {model.contextTokens
                                  ? `${formatNumber(model.contextTokens)} tokens`
                                  : 'Default context'}
                              </span>
                              {model.capabilities.vision ? (
                                <Badge tone="neutral">Vision</Badge>
                              ) : null}
                              {model.capabilities.reasoning ? (
                                <Badge tone="neutral">Reasoning</Badge>
                              ) : null}
                              {isHidden ? <Badge tone="muted">Hidden</Badge> : null}
                            </div>
                            <Button
                              size="sm"
                              variant="ghost"
                              loading={busyId === modelKey}
                              leadingIcon={
                                isHidden ? (
                                  <Eye size={15} strokeWidth={1.8} aria-hidden="true" />
                                ) : (
                                  <EyeOff size={15} strokeWidth={1.8} aria-hidden="true" />
                                )
                              }
                              onClick={() => void toggleHidden(modelKey, !isHidden)}
                            >
                              {isHidden ? 'Unhide' : 'Hide'}
                            </Button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              ))}
            </div>
          )}
        </>
      )}
    </AdminSection>
  );
}
