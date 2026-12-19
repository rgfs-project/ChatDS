import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import type { AdminSettingsDto, ModelsResponseDto } from '@shared/api';
import { LIMITS } from '@shared/api';
import { RefreshCw } from 'lucide-react';
import { api } from '../../api/endpoints';
import { useResource } from '../../lib/useResource';
import { useModels } from '../../state/models';
import { useToast } from '../../state/toast';
import { errorMessage } from '../../lib/errors';
import { formatBytes } from '../../lib/format';
import { AdminError, AdminLoading, AdminSection } from './AdminShared';
import { Button } from '../ui/Button';
import { SelectInput, TextInput } from '../ui/Input';

interface FieldErrors {
  maxFileSize?: string;
  maxPerMessage?: string;
  maxTotalBytesPerUser?: string;
  maxInlinedTextBytes?: string;
}

export function AdminSettings() {
  const toast = useToast();
  const modelsContext = useModels();
  const settings = useResource<AdminSettingsDto>('/api/admin/settings');
  const models = useResource<ModelsResponseDto>('/api/models');

  const [registrationMode, setRegistrationMode] = useState<'open' | 'closed'>('closed');
  const [defaultProviderId, setDefaultProviderId] = useState('');
  const [defaultModelId, setDefaultModelId] = useState('');
  const [maxFileSize, setMaxFileSize] = useState('10485760');
  const [maxPerMessage, setMaxPerMessage] = useState(String(LIMITS.maxAttachmentsPerMessage));
  const [maxTotalBytesPerUser, setMaxTotalBytesPerUser] = useState('1073741824');
  const [maxInlinedTextBytes, setMaxInlinedTextBytes] = useState('262144');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const data = settings.data;
    if (!data) return;
    setRegistrationMode(data.registrationMode);
    setDefaultProviderId(data.defaultProviderId ?? '');
    setDefaultModelId(data.defaultModelId ?? '');
    setMaxFileSize(String(data.attachments.maxFileSize));
    setMaxPerMessage(String(data.attachments.maxPerMessage));
    setMaxTotalBytesPerUser(String(data.attachments.maxTotalBytesPerUser));
    setMaxInlinedTextBytes(String(data.attachments.maxInlinedTextBytes));
  }, [settings.data]);

  const providers = models.data?.providers ?? [];
  const selectedProvider = providers.find((provider) => provider.id === defaultProviderId);
  const providerModels = selectedProvider?.models ?? [];

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextErrors: FieldErrors = {};
    const fileSize = Number(maxFileSize);
    const perMessage = Number(maxPerMessage);
    const totalBytes = Number(maxTotalBytesPerUser);
    const inlined = Number(maxInlinedTextBytes);

    if (!Number.isInteger(fileSize) || fileSize < 1) {
      nextErrors.maxFileSize = 'Enter a positive whole number of bytes.';
    }
    if (
      !Number.isInteger(perMessage) ||
      perMessage < 1 ||
      perMessage > LIMITS.maxAttachmentsPerMessage
    ) {
      nextErrors.maxPerMessage = `Use 1–${LIMITS.maxAttachmentsPerMessage}.`;
    }
    if (!Number.isInteger(totalBytes) || totalBytes < 1) {
      nextErrors.maxTotalBytesPerUser = 'Enter a positive whole number of bytes.';
    }
    if (!Number.isInteger(inlined) || inlined < 0) {
      nextErrors.maxInlinedTextBytes = 'Enter zero or a positive whole number of bytes.';
    }
    setErrors(nextErrors);
    setFormError(null);
    if (Object.keys(nextErrors).length > 0) return;

    setSaving(true);
    try {
      await api.updateAdminSettings({
        registrationMode,
        defaultProviderId: defaultProviderId || null,
        defaultModelId: defaultProviderId && defaultModelId ? defaultModelId : null,
        attachments: {
          maxFileSize: fileSize,
          maxPerMessage: perMessage,
          maxTotalBytesPerUser: totalBytes,
          maxInlinedTextBytes: inlined,
        },
      });
      toast.notify({ variant: 'success', message: 'Settings saved.' });
      settings.reload();
      void modelsContext.load();
    } catch (error) {
      setFormError(errorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  if (settings.status === 'loading' && !settings.data) {
    return <AdminLoading label="Loading settings" />;
  }
  if (settings.status === 'error' && !settings.data) {
    return (
      <AdminError
        error={settings.error}
        onRetry={() => {
          settings.reload();
          models.reload();
        }}
      />
    );
  }

  return (
    <AdminSection
      title="Settings"
      description="Registration, the default model, and attachment limits for this server."
    >
      <form className="admin-settings-form" onSubmit={(event) => void onSubmit(event)}>
        <fieldset className="admin-fieldset">
          <legend>Registration</legend>
          <SelectInput
            label="Registration mode"
            value={registrationMode}
            hint="Open registration lets anyone create an account. Closed registration requires an administrator."
            onChange={(event) =>
              setRegistrationMode(event.target.value === 'open' ? 'open' : 'closed')
            }
          >
            <option value="closed">Closed</option>
            <option value="open">Open</option>
          </SelectInput>
        </fieldset>

        <fieldset className="admin-fieldset">
          <legend>Default model</legend>
          {models.error ? (
            <p className="admin-inline-note" role="status">
              {errorMessage(models.error)}{' '}
              <button type="button" className="text-button" onClick={models.reload}>
                Retry
              </button>
            </p>
          ) : null}
          <div className="admin-form-grid__two">
            <SelectInput
              label="Default provider"
              value={defaultProviderId}
              disabled={models.status === 'loading' && !models.data}
              onChange={(event) => {
                const value = event.target.value;
                setDefaultProviderId(value);
                if (value !== defaultProviderId) setDefaultModelId('');
              }}
            >
              <option value="">None</option>
              {defaultProviderId && !selectedProvider ? (
                <option value={defaultProviderId}>{defaultProviderId} (unavailable)</option>
              ) : null}
              {providers.map((provider) => (
                <option value={provider.id} key={provider.id}>
                  {provider.name}
                  {provider.status === 'unavailable' ? ' (unavailable)' : ''}
                </option>
              ))}
            </SelectInput>
            <SelectInput
              label="Default model"
              value={defaultModelId}
              disabled={!defaultProviderId}
              hint={!defaultProviderId ? 'Choose a provider first.' : undefined}
              onChange={(event) => setDefaultModelId(event.target.value)}
            >
              <option value="">Server default</option>
              {defaultModelId && !providerModels.some((model) => model.id === defaultModelId) ? (
                <option value={defaultModelId}>{defaultModelId} (unavailable)</option>
              ) : null}
              {providerModels.map((model) => (
                <option value={model.id} key={model.id}>
                  {model.name}
                </option>
              ))}
            </SelectInput>
          </div>
        </fieldset>

        <fieldset className="admin-fieldset">
          <legend>Attachments</legend>
          <p className="admin-fieldset__hint">
            Values are bytes. The per-message count is also capped by the conversation format.
          </p>
          <div className="admin-form-grid">
            <TextInput
              label="Maximum file size"
              type="number"
              min={1}
              step={1}
              value={maxFileSize}
              error={errors.maxFileSize}
              hint={`≈ ${formatBytes(Number(maxFileSize) || 0)}`}
              onChange={(event) => setMaxFileSize(event.target.value)}
            />
            <TextInput
              label="Maximum files per message"
              type="number"
              min={1}
              max={LIMITS.maxAttachmentsPerMessage}
              step={1}
              value={maxPerMessage}
              error={errors.maxPerMessage}
              hint={`1–${LIMITS.maxAttachmentsPerMessage}`}
              onChange={(event) => setMaxPerMessage(event.target.value)}
            />
            <TextInput
              label="Maximum storage per user"
              type="number"
              min={1}
              step={1}
              value={maxTotalBytesPerUser}
              error={errors.maxTotalBytesPerUser}
              hint={`≈ ${formatBytes(Number(maxTotalBytesPerUser) || 0)}`}
              onChange={(event) => setMaxTotalBytesPerUser(event.target.value)}
            />
            <TextInput
              label="Maximum inlined text per attachment"
              type="number"
              min={0}
              step={1}
              value={maxInlinedTextBytes}
              error={errors.maxInlinedTextBytes}
              hint={`≈ ${formatBytes(Number(maxInlinedTextBytes) || 0)}`}
              onChange={(event) => setMaxInlinedTextBytes(event.target.value)}
            />
          </div>
        </fieldset>

        {formError ? (
          <p className="form-error" role="alert">
            {formError}
          </p>
        ) : null}

        <div className="admin-settings-form__actions">
          <Button
            type="button"
            leadingIcon={<RefreshCw size={15} strokeWidth={1.8} aria-hidden="true" />}
            onClick={() => {
              settings.reload();
              models.reload();
            }}
            disabled={saving}
          >
            Reload
          </Button>
          <Button type="submit" variant="primary" loading={saving}>
            Save settings
          </Button>
        </div>
      </form>
    </AdminSection>
  );
}
