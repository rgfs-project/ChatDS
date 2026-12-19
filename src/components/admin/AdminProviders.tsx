import { useState } from 'react';
import type { FormEvent } from 'react';
import type { AdminProviderDto, AdminProviderListDto, TestConnectionDto } from '@shared/api';
import { KeyRound, Pencil, RefreshCw, Trash2, Wifi, WifiOff } from 'lucide-react';
import { api } from '../../api/endpoints';
import type { AdminProviderWrite } from '../../api/endpoints';
import { useResource } from '../../lib/useResource';
import { useModels } from '../../state/models';
import { useToast } from '../../state/toast';
import { errorMessage } from '../../lib/errors';
import { formatNumber } from '../../lib/format';
import { AdminError, AdminLoading, AdminSection } from './AdminShared';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Checkbox, TextInput } from '../ui/Input';
import { Modal } from '../ui/Modal';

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

function ProviderForm({
  provider,
  submitting,
  error,
  onSubmit,
  onCancel,
  submitLabel,
}: {
  provider: AdminProviderDto | null;
  submitting: boolean;
  error: string | null;
  onSubmit: (payload: AdminProviderWrite) => Promise<void>;
  onCancel?: () => void;
  submitLabel: string;
}) {
  const [values, setValues] = useState<ProviderFormValues>(() => initialValues(provider));
  const [errors, setErrors] = useState<ProviderFormErrors>({});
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

    try {
      await onSubmit(payload);
      setValues(initialValues(provider));
    } catch {
      // The parent renders the API error above the form.
    }
  };

  return (
    <form className="admin-form-grid" onSubmit={(event) => void submit(event)}>
      <TextInput
        label="Name"
        required
        value={values.name}
        error={errors.name}
        placeholder="Local llama.cpp"
        onChange={(event) => update('name', event.target.value)}
      />
      <TextInput
        label="Base URL"
        type="url"
        required
        value={values.baseUrl}
        error={errors.baseUrl}
        placeholder="http://127.0.0.1:8080/v1"
        spellCheck={false}
        onChange={(event) => update('baseUrl', event.target.value)}
      />
      <TextInput
        label="API key"
        type="password"
        autoComplete="new-password"
        value={values.apiKey}
        placeholder={provider?.hasApiKey ? 'Configured — leave blank to keep' : 'Optional API key'}
        hint={
          provider?.hasApiKey
            ? 'A key is configured. It is write-only and never displayed.'
            : 'Stored on the server and never returned to the browser.'
        }
        onChange={(event) => update('apiKey', event.target.value)}
      />
      <div className="admin-form-grid__two">
        <TextInput
          label="Timeout (ms)"
          type="number"
          min={1000}
          step={500}
          required
          value={values.timeoutMs}
          error={errors.timeoutMs}
          onChange={(event) => update('timeoutMs', event.target.value)}
        />
        <TextInput
          label="Context tokens"
          type="number"
          min={1}
          step={1}
          value={values.contextTokens}
          error={errors.contextTokens}
          placeholder="Provider default"
          onChange={(event) => update('contextTokens', event.target.value)}
        />
      </div>
      <div className="admin-form-grid__checks">
        <Checkbox
          label="Supports vision"
          hint="Image attachments can be sent to vision-capable models."
          checked={values.vision}
          onChange={(event) => update('vision', event.target.checked)}
        />
        <Checkbox
          label="Supports reasoning"
          hint="Reasoning output is displayed separately from the answer."
          checked={values.reasoning}
          onChange={(event) => update('reasoning', event.target.checked)}
        />
        {editing && provider?.hasApiKey ? (
          <Checkbox
            label="Clear the stored API key"
            checked={values.clearApiKey}
            onChange={(event) => update('clearApiKey', event.target.checked)}
          />
        ) : null}
      </div>
      {error ? (
        <p className="form-error admin-form-grid__wide" role="alert">
          {error}
        </p>
      ) : null}
      <div className="admin-form-grid__actions">
        {onCancel ? (
          <Button onClick={onCancel} disabled={submitting}>
            Cancel
          </Button>
        ) : null}
        <Button type="submit" variant="primary" loading={submitting}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

interface TestState {
  status: 'loading' | 'done';
  result?: TestConnectionDto;
  error?: string;
}

export function AdminProviders() {
  const toast = useToast();
  const models = useModels();
  const resource = useResource<AdminProviderListDto>('/api/admin/providers');
  const providers = resource.data?.providers ?? [];

  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createVersion, setCreateVersion] = useState(0);
  const [editing, setEditing] = useState<AdminProviderDto | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [tests, setTests] = useState<Record<string, TestState>>({});
  const [deleteTarget, setDeleteTarget] = useState<AdminProviderDto | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const refreshEverything = () => {
    resource.reload();
    void models.load();
  };

  const createProvider = async (payload: AdminProviderWrite) => {
    setCreating(true);
    setCreateError(null);
    try {
      await api.createAdminProvider(payload);
      toast.notify({ variant: 'success', message: 'Provider added.' });
      setCreateVersion((value) => value + 1);
      refreshEverything();
    } catch (error) {
      setCreateError(errorMessage(error));
      throw error;
    } finally {
      setCreating(false);
    }
  };

  const saveProvider = async (payload: AdminProviderWrite) => {
    if (!editing) return;
    setSavingEdit(true);
    setEditError(null);
    try {
      await api.updateAdminProvider(editing.id, payload);
      toast.notify({ variant: 'success', message: 'Provider updated.' });
      setEditing(null);
      refreshEverything();
    } catch (error) {
      setEditError(errorMessage(error));
      throw error;
    } finally {
      setSavingEdit(false);
    }
  };

  const testProvider = async (provider: AdminProviderDto) => {
    setTests((current) => ({ ...current, [provider.id]: { status: 'loading' } }));
    try {
      const result = await api.testAdminProvider(provider.id);
      setTests((current) => ({
        ...current,
        [provider.id]: { status: 'done', result },
      }));
    } catch (error) {
      setTests((current) => ({
        ...current,
        [provider.id]: { status: 'done', error: errorMessage(error) },
      }));
    }
  };

  const refreshProvider = async (provider: AdminProviderDto) => {
    setBusyId(provider.id);
    try {
      await api.refreshAdminProvider(provider.id);
      toast.notify({ variant: 'success', message: `Refreshed models for ${provider.name}.` });
      refreshEverything();
    } catch (error) {
      toast.notify({
        variant: 'error',
        title: 'Could not refresh models',
        message: errorMessage(error),
      });
    } finally {
      setBusyId(null);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.deleteAdminProvider(deleteTarget.id);
      toast.notify({ variant: 'success', message: `Removed ${deleteTarget.name}.` });
      setDeleteTarget(null);
      refreshEverything();
    } catch (error) {
      setDeleteError(errorMessage(error));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <AdminSection
      title="Providers"
      description="OpenAI-compatible endpoints. API keys are write-only and never returned by the server."
    >
      <div className="admin-create-card">
        <h3>Add a provider</h3>
        <ProviderForm
          key={`create-${createVersion}`}
          provider={null}
          submitting={creating}
          error={createError}
          onSubmit={createProvider}
          submitLabel="Add provider"
        />
      </div>

      {resource.status === 'loading' && !resource.data ? (
        <AdminLoading label="Loading providers" />
      ) : resource.status === 'error' && !resource.data ? (
        <AdminError error={resource.error} onRetry={resource.reload} />
      ) : providers.length === 0 ? (
        <p className="admin-empty">No providers are configured.</p>
      ) : (
        <ul className="provider-list">
          {providers.map((provider) => {
            const test = tests[provider.id];
            return (
              <li className="provider-card" key={provider.id}>
                <div className="provider-card__header">
                  <div>
                    <h3>{provider.name}</h3>
                    <code className="provider-card__url">{provider.baseUrl}</code>
                  </div>
                  <div className="provider-card__badges">
                    <Badge
                      tone={
                        provider.status === 'ok'
                          ? 'success'
                          : provider.status === 'stale'
                            ? 'warning'
                            : 'danger'
                      }
                    >
                      {provider.status === 'ok'
                        ? 'Available'
                        : provider.status === 'stale'
                          ? 'Stale'
                          : 'Unavailable'}
                    </Badge>
                    <Badge tone={provider.hasApiKey ? 'accent' : 'muted'}>
                      <KeyRound size={12} strokeWidth={2} aria-hidden="true" />
                      {provider.hasApiKey ? 'API key set' : 'No API key'}
                    </Badge>
                  </div>
                </div>

                <dl className="provider-card__facts">
                  <div>
                    <dt>Timeout</dt>
                    <dd>{formatNumber(provider.timeoutMs)} ms</dd>
                  </div>
                  <div>
                    <dt>Context</dt>
                    <dd>
                      {provider.contextTokens
                        ? formatNumber(provider.contextTokens)
                        : 'Provider default'}
                    </dd>
                  </div>
                  <div>
                    <dt>Capabilities</dt>
                    <dd>
                      {provider.capabilities.vision || provider.capabilities.reasoning ? (
                        <span className="provider-card__caps">
                          {provider.capabilities.vision ? (
                            <Badge tone="neutral">Vision</Badge>
                          ) : null}
                          {provider.capabilities.reasoning ? (
                            <Badge tone="neutral">Reasoning</Badge>
                          ) : null}
                        </span>
                      ) : (
                        'Text only'
                      )}
                    </dd>
                  </div>
                </dl>

                <div className="provider-card__actions">
                  <Button
                    size="sm"
                    leadingIcon={
                      test?.status === 'done' && test.result?.ok ? (
                        <Wifi size={15} strokeWidth={1.8} aria-hidden="true" />
                      ) : (
                        <WifiOff size={15} strokeWidth={1.8} aria-hidden="true" />
                      )
                    }
                    loading={test?.status === 'loading'}
                    onClick={() => void testProvider(provider)}
                  >
                    Test connection
                  </Button>
                  <Button
                    size="sm"
                    leadingIcon={<RefreshCw size={15} strokeWidth={1.8} aria-hidden="true" />}
                    loading={busyId === provider.id}
                    onClick={() => void refreshProvider(provider)}
                  >
                    Refresh models
                  </Button>
                  <Button
                    size="sm"
                    leadingIcon={<Pencil size={15} strokeWidth={1.8} aria-hidden="true" />}
                    onClick={() => {
                      setEditing(provider);
                      setEditError(null);
                    }}
                  >
                    Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    leadingIcon={<Trash2 size={15} strokeWidth={1.8} aria-hidden="true" />}
                    onClick={() => {
                      setDeleteTarget(provider);
                      setDeleteError(null);
                    }}
                  >
                    Remove
                  </Button>
                </div>

                {test?.status === 'done' ? (
                  <p
                    className={
                      test.result?.ok
                        ? 'provider-test provider-test--ok'
                        : 'provider-test provider-test--error'
                    }
                    role="status"
                  >
                    {test.result?.ok
                      ? `Connected · ${formatNumber(test.result.latencyMs)} ms · ${formatNumber(
                          test.result.modelCount,
                        )} models`
                      : `Connection failed${test.result?.error ? ` · ${test.result.error}` : ''}${
                          test.error ? ` · ${test.error}` : ''
                        }`}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      <Modal
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing ? `Edit ${editing.name}` : 'Edit provider'}
        description="Changing the endpoint validates it again on the server."
        size="lg"
      >
        {editing ? (
          <ProviderForm
            key={editing.id}
            provider={editing}
            submitting={savingEdit}
            error={editError}
            onSubmit={saveProvider}
            onCancel={() => setEditing(null)}
            submitLabel="Save changes"
          />
        ) : null}
      </Modal>

      <Modal
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        title={deleteTarget ? `Remove ${deleteTarget.name}?` : 'Remove provider'}
        description="Models from this provider disappear from the selector. Existing conversations are unaffected."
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
        ) : (
          <p className="modal__hint">This cannot be undone.</p>
        )}
      </Modal>
    </AdminSection>
  );
}
