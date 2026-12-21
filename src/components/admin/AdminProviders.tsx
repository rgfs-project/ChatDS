import { useState } from 'react';
import type { FormEvent } from 'react';
import type { AdminProviderDto, AdminProviderListDto, TestConnectionDto } from '@shared/api';
import { Plus, RefreshCw, Trash2, Wifi } from 'lucide-react';
import { api } from '../../api/endpoints';
import type { AdminProviderWrite } from '../../api/endpoints';
import { useResource } from '../../lib/useResource';
import { useModels } from '../../state/models';
import { useToast } from '../../state/toast';
import { errorMessage } from '../../lib/errors';
import { formatNumber } from '../../lib/format';
import { AdminError, AdminLoading } from './AdminShared';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Badge';
import { Modal } from '../ui/Modal';
import { useSettingsPages } from '../settings/SettingsPageContext';
import {
  SettingsActionRow,
  SettingsActions,
  SettingsGroup,
  SettingsInputRow,
  SettingsNavRow,
  SettingsPanelNote,
  SettingsStatus,
  SettingsToggleRow,
} from '../settings/SettingsList';

interface ProviderFormValues {
  name: string;
  baseUrl: string;
  apiKey: string;
  timeoutMs: string;
  contextTokens: string;
  vision: boolean;
  reasoning: boolean;
  clearApiKey: boolean;
}

interface ProviderFormErrors {
  name?: string;
  baseUrl?: string;
  timeoutMs?: string;
  contextTokens?: string;
}

function initialValues(provider: AdminProviderDto | null): ProviderFormValues {
  return {
    name: provider?.name ?? '',
    baseUrl: provider?.baseUrl ?? '',
    apiKey: '',
    timeoutMs: String(provider?.timeoutMs ?? 120000),
    contextTokens:
      provider?.contextTokens !== null && provider?.contextTokens !== undefined
        ? String(provider.contextTokens)
        : '',
    vision: provider?.capabilities.vision ?? false,
    reasoning: provider?.capabilities.reasoning ?? false,
    clearApiKey: false,
  };
}

function ProviderDetail({
  provider,
  onSubmit,
  onCancel,
  onRemove,
  onChanged,
}: {
  provider: AdminProviderDto | null;
  onSubmit: (payload: AdminProviderWrite) => Promise<void>;
  onCancel: () => void;
  onRemove?: (provider: AdminProviderDto) => void;
  onChanged: () => void;
}) {
  const [values, setValues] = useState<ProviderFormValues>(() => initialValues(provider));
  const [errors, setErrors] = useState<ProviderFormErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [test, setTest] = useState<TestConnectionDto | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const editing = provider !== null;

  const update = <K extends keyof ProviderFormValues>(key: K, value: ProviderFormValues[K]) => {
    setValues((current) => ({ ...current, [key]: value }));
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextErrors: ProviderFormErrors = {};
    const name = values.name.trim();
    const baseUrl = values.baseUrl.trim();
    if (!name) nextErrors.name = 'A provider name is required.';
    try {
      const url = new URL(baseUrl);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        nextErrors.baseUrl = 'Use an http:// or https:// URL.';
      }
    } catch {
      nextErrors.baseUrl = 'Enter a valid URL.';
    }
    const timeout = Number(values.timeoutMs);
    if (!Number.isInteger(timeout) || timeout < 1000) {
      nextErrors.timeoutMs = 'Use at least 1000 ms.';
    }
    let contextTokens: number | null = null;
    if (values.contextTokens.trim()) {
      const parsed = Number(values.contextTokens);
      if (!Number.isInteger(parsed) || parsed < 1) {
        nextErrors.contextTokens = 'Enter a positive whole number.';
      } else {
        contextTokens = parsed;
      }
    }
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    const payload: AdminProviderWrite = {
      name,
      baseUrl,
      timeoutMs: timeout,
      contextTokens,
      capabilities: { vision: values.vision, reasoning: values.reasoning },
    };
    if (values.apiKey.trim()) payload.apiKey = values.apiKey.trim();
    if (editing && values.clearApiKey) payload.clearApiKey = true;

    setSubmitting(true);
    setFormError(null);
    try {
      await onSubmit(payload);
    } catch (error) {
      setFormError(errorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  const runTest = async () => {
    if (!provider) return;
    setTesting(true);
    setTest(null);
    setTestError(null);
    try {
      setTest(await api.testAdminProvider(provider.id));
    } catch (error) {
      setTestError(errorMessage(error));
    } finally {
      setTesting(false);
    }
  };

  const refreshModels = async () => {
    if (!provider) return;
    setRefreshing(true);
    try {
      await api.refreshAdminProvider(provider.id);
      onChanged();
    } catch (error) {
      setTestError(errorMessage(error));
    } finally {
      setRefreshing(false);
    }
  };

  let testNote = null;
  if (testing) {
    testNote = <SettingsPanelNote>Testing the connection…</SettingsPanelNote>;
  } else if (test) {
    testNote = test.ok ? (
      <SettingsPanelNote>
        <span className="settings-note__facts">
          <Badge tone="success">Connected</Badge>
          <span className="settings-note__fact">{formatNumber(test.latencyMs)} ms</span>
          <span className="settings-note__fact">{formatNumber(test.modelCount)} models</span>
        </span>
      </SettingsPanelNote>
    ) : (
      <SettingsPanelNote tone="error">
        Connection failed{test.error ? ` — ${test.error}` : ''}
      </SettingsPanelNote>
    );
  } else if (testError) {
    testNote = <SettingsPanelNote tone="error">{testError}</SettingsPanelNote>;
  }

  return (
    <form onSubmit={(event) => void submit(event)}>
      <SettingsGroup>
        <SettingsInputRow
          label="Name"
          value={values.name}
          error={errors.name}
          onChange={(value) => update('name', value)}
        />
        <SettingsInputRow
          label="Base URL"
          value={values.baseUrl}
          error={errors.baseUrl}
          onChange={(value) => update('baseUrl', value)}
        />
        <SettingsInputRow
          label="API key"
          type="password"
          placeholder={provider?.hasApiKey ? 'Configured' : 'Optional'}
          value={values.apiKey}

          onChange={(value) => update('apiKey', value)}
        />
      </SettingsGroup>

      <SettingsGroup>
        <SettingsInputRow
          label="Timeout"
          type="number"
          min={1000}
          step={500}
          value={values.timeoutMs}
          error={errors.timeoutMs}
          onChange={(value) => update('timeoutMs', value)}
        />
        <SettingsInputRow
          label="Context tokens"
          type="number"
          min={1}
          step={1}
          value={values.contextTokens}
          error={errors.contextTokens}
          onChange={(value) => update('contextTokens', value)}
        />
      </SettingsGroup>

      <SettingsGroup>
        <SettingsToggleRow
          label="Vision"
          checked={values.vision}
          onChange={(checked) => update('vision', checked)}
        />
        <SettingsToggleRow
          label="Reasoning"
          checked={values.reasoning}
          onChange={(checked) => update('reasoning', checked)}
        />
        {editing && provider?.hasApiKey ? (
          <SettingsToggleRow
            label="Clear the stored API key"
            checked={values.clearApiKey}
            onChange={(checked) => update('clearApiKey', checked)}
          />
        ) : null}
      </SettingsGroup>

      {provider ? (
        <>
          <SettingsGroup>
            <SettingsActionRow
              label="Test connection"
              icon={
                <Wifi
                  className="settings-row__icon"
                  size={16}
                  strokeWidth={1.8}
                  aria-hidden="true"
                />
              }
              loading={testing}
              onClick={() => void runTest()}
            />
            <SettingsActionRow
              label="Refresh models"
              icon={
                <RefreshCw
                  className="settings-row__icon"
                  size={16}
                  strokeWidth={1.8}
                  aria-hidden="true"
                />
              }
              loading={refreshing}
              onClick={() => void refreshModels()}
            />
          </SettingsGroup>

          {testNote}
        </>
      ) : null}

      {formError ? <SettingsPanelNote tone="error">{formError}</SettingsPanelNote> : null}

      <SettingsActions>
        <Button onClick={onCancel} disabled={submitting}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" loading={submitting}>
          {editing ? 'Save changes' : 'Add provider'}
        </Button>
      </SettingsActions>

      {provider ? (
        <>
          <SettingsGroup>
            <SettingsActionRow
              label="Remove provider…"
              danger
              icon={
                <Trash2
                  className="settings-row__icon"
                  size={16}
                  strokeWidth={1.8}
                  aria-hidden="true"
                />
              }
              onClick={() => onRemove?.(provider)}
            />
          </SettingsGroup>
        </>
      ) : null}
    </form>
  );
}

export function AdminProviders() {
  const toast = useToast();
  const models = useModels();
  const { push, pop } = useSettingsPages();
  const resource = useResource<AdminProviderListDto>('/api/admin/providers');
  const providers = resource.data?.providers ?? [];
  const [deleteTarget, setDeleteTarget] = useState<AdminProviderDto | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const refreshEverything = () => {
    resource.reload();
    void models.load();
  };

  const saveProvider = async (provider: AdminProviderDto | null, payload: AdminProviderWrite) => {
    if (provider) {
      await api.updateAdminProvider(provider.id, payload);
      toast.notify({ variant: 'success', message: 'Provider updated.' });
    } else {
      await api.createAdminProvider(payload);
      toast.notify({ variant: 'success', message: 'Provider added.' });
    }
    refreshEverything();
    pop();
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.deleteAdminProvider(deleteTarget.id);
      toast.notify({ variant: 'success', message: `Removed ${deleteTarget.name}.` });
      setDeleteTarget(null);
      pop();
      refreshEverything();
    } catch (error) {
      setDeleteError(errorMessage(error));
    } finally {
      setDeleting(false);
    }
  };

  const openProvider = (provider: AdminProviderDto | null) => {
    push({
      title: provider ? provider.name : 'Add Provider',
      content: (
        <ProviderDetail
          provider={provider}
          onSubmit={(payload) => saveProvider(provider, payload)}
          onCancel={pop}
          onRemove={(target) => {
            setDeleteError(null);
            setDeleteTarget(target);
          }}
          onChanged={refreshEverything}
        />
      ),
    });
  };

  return (
    <>
      {resource.status === 'loading' && !resource.data ? (
        <AdminLoading label="Loading providers" />
      ) : resource.status === 'error' && !resource.data ? (
        <AdminError error={resource.error} onRetry={resource.reload} />
      ) : (
        <>
          <SettingsGroup>
            {providers.length === 0 ? (
              <div className="settings-row settings-row--muted">No providers are configured.</div>
            ) : (
              providers.map((provider) => (
                <SettingsNavRow
                  key={provider.id}
                  label={provider.name}

                  value={<SettingsStatus status={provider.status} />}
                  onClick={() => openProvider(provider)}
                />
              ))
            )}
          </SettingsGroup>

          <SettingsGroup>
            <SettingsActionRow
              label="Add Provider…"
              icon={
                <Plus
                  className="settings-row__icon"
                  size={16}
                  strokeWidth={1.9}
                  aria-hidden="true"
                />
              }
              onClick={() => openProvider(null)}
            />
          </SettingsGroup>
        </>
      )}

      <Modal
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        title={deleteTarget ? `Remove ${deleteTarget.name}?` : 'Remove provider'}
        description="Models from this provider disappear from the selector. Existing conversations are unaffected. This cannot be undone."
        size="sm"
        footer={
          <div className="modal__actions">
            <Button onClick={() => setDeleteTarget(null)} disabled={deleting} data-autofocus>
              Cancel
            </Button>
            <Button variant="danger" loading={deleting} onClick={() => void confirmDelete()}>
              Remove provider
            </Button>
          </div>
        }
      >
        {deleteError ? (
          <p className="form-error" role="alert">
            {deleteError}
          </p>
        ) : null}
      </Modal>
    </>
  );
}
