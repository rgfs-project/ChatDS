import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import type { AdminSettingsDto, ModelsResponseDto } from '@shared/api';
import { LIMITS } from '@shared/api';
import { api } from '../../api/endpoints';
import { useResource } from '../../lib/useResource';
import { useModels } from '../../state/models';
import { useToast } from '../../state/toast';
import { errorMessage } from '../../lib/errors';
import { formatBytes } from '../../lib/format';
import { AdminError, AdminLoading } from './AdminShared';
import { Button } from '../ui/Button';
import {
  SettingsActionRow,
  SettingsActions,
  SettingsGroup,
  SettingsInputRow,
  SettingsPanelNote,
  SettingsSelectRow,
} from '../settings/SettingsList';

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
  const [kiwixBaseUrl, setKiwixBaseUrl] = useState('');
  const [kiwixBooks, setKiwixBooks] = useState('');
  const [kiwixNote, setKiwixNote] = useState<string | null>(null);
  const [kiwixTesting, setKiwixTesting] = useState(false);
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
    setKiwixBaseUrl(data.kiwix.baseUrl ?? '');
    setKiwixBooks(data.kiwix.books.join(', '));
  }, [settings.data]);

  const kiwixBookList = () =>
    kiwixBooks
      .split(',')
      .map((book) => book.trim())
      .filter((book) => book.length > 0);

  const testKiwix = async () => {
    setKiwixNote(null);
    setKiwixTesting(true);
    try {
      const status = await api.testKiwix({
        ...(kiwixBaseUrl.trim() ? { baseUrl: kiwixBaseUrl.trim() } : {}),
        books: kiwixBookList(),
      });
      setKiwixNote(
        status.ok
          ? `Reached the library: ${status.books.length} book${status.books.length === 1 ? '' : 's'}${status.language ? `, mostly ${status.language}` : ''}.`
          : 'The library did not answer. Check the address and that kiwix-serve is running.',
      );
    } catch (error) {
      setKiwixNote(errorMessage(error));
    } finally {
      setKiwixTesting(false);
    }
  };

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
        kiwix: {
          baseUrl: kiwixBaseUrl.trim() || null,
          books: kiwixBookList(),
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
    <form onSubmit={(event) => void onSubmit(event)}>
      <SettingsGroup>
        <SettingsSelectRow
          label="Registration"
          value={registrationMode}
          onChange={(value) => setRegistrationMode(value === 'open' ? 'open' : 'closed')}
        >
          <option value="closed">Closed</option>
          <option value="open">Open</option>
        </SettingsSelectRow>
      </SettingsGroup>

      <SettingsGroup>
        <SettingsSelectRow
          label="Provider"
          value={defaultProviderId}
          disabled={models.status === 'loading' && !models.data}
          onChange={(value) => {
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
        </SettingsSelectRow>
        <SettingsSelectRow
          label="Model"
          detail={!defaultProviderId ? 'Choose a provider first.' : undefined}
          value={defaultModelId}
          disabled={!defaultProviderId}
          onChange={setDefaultModelId}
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
        </SettingsSelectRow>
      </SettingsGroup>

      {models.error ? (
        <SettingsPanelNote tone="error">
          {errorMessage(models.error)}{' '}
          <button type="button" className="text-button" onClick={models.reload}>
            Retry
          </button>
        </SettingsPanelNote>
      ) : null}

      <SettingsGroup>
        <SettingsInputRow
          label="Maximum file size"
          type="number"
          min={1}
          step={1}
          value={maxFileSize}
          error={errors.maxFileSize}
          detail={`≈ ${formatBytes(Number(maxFileSize) || 0)}`}
          onChange={setMaxFileSize}
        />
        <SettingsInputRow
          label="Maximum files per message"
          type="number"
          min={1}
          max={LIMITS.maxAttachmentsPerMessage}
          step={1}
          value={maxPerMessage}
          error={errors.maxPerMessage}
          detail={`1–${LIMITS.maxAttachmentsPerMessage}`}
          onChange={setMaxPerMessage}
        />
        <SettingsInputRow
          label="Maximum storage per user"
          type="number"
          min={1}
          step={1}
          value={maxTotalBytesPerUser}
          error={errors.maxTotalBytesPerUser}
          detail={`≈ ${formatBytes(Number(maxTotalBytesPerUser) || 0)}`}
          onChange={setMaxTotalBytesPerUser}
        />
        <SettingsInputRow
          label="Maximum inlined text per attachment"
          type="number"
          min={0}
          step={1}
          value={maxInlinedTextBytes}
          error={errors.maxInlinedTextBytes}
          detail={`≈ ${formatBytes(Number(maxInlinedTextBytes) || 0)}`}
          onChange={setMaxInlinedTextBytes}
        />
      </SettingsGroup>

      <SettingsGroup>
        <SettingsInputRow
          label="Offline library"
          value={kiwixBaseUrl}
          placeholder="http://kiwix.local:8080"
          detail="A kiwix-serve address. Leave empty to offer no library tools."
          onChange={(value) => {
            setKiwixBaseUrl(value);
            setKiwixNote(null);
          }}
        />
        <SettingsInputRow
          label="Books to search"
          value={kiwixBooks}
          placeholder="wikipedia_en_all_maxi"
          detail="Comma separated book names. Empty searches the books in one language."
          onChange={(value) => {
            setKiwixBooks(value);
            setKiwixNote(null);
          }}
        />
        <SettingsActionRow
          label="Test library"
          value={kiwixTesting ? 'Asking…' : 'Reaches the catalog'}
          onClick={() => void testKiwix()}
          loading={kiwixTesting}
        />
        {kiwixNote ? <SettingsPanelNote>{kiwixNote}</SettingsPanelNote> : null}
      </SettingsGroup>

      {formError ? <SettingsPanelNote tone="error">{formError}</SettingsPanelNote> : null}

      <SettingsActions>
        <Button
          type="button"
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
      </SettingsActions>
    </form>
  );
}
