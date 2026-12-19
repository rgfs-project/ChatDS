import { useState } from 'react';
import type { FormEvent } from 'react';
import { LIMITS } from '@shared/api';
import { useAuth } from '../../state/auth';
import { useToast } from '../../state/toast';
import { errorMessage } from '../../lib/errors';
import { Button } from '../ui/Button';
import { PasswordInput } from '../ui/Input';
import { useSettingsPages } from './SettingsPageContext';
import { SettingsGroup, SettingsNavRow } from './SettingsList';

interface FieldErrors {
  current?: string;
  next?: string;
  confirm?: string;
}

function ChangePasswordForm({ onDone }: { onDone: () => void }) {
  const auth = useAuth();
  const toast = useToast();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextErrors: FieldErrors = {};
    if (!current) nextErrors.current = 'Enter your current password.';
    if (next.length < LIMITS.passwordMin) {
      nextErrors.next = `Use at least ${LIMITS.passwordMin} characters.`;
    } else if (next.length > LIMITS.passwordMax) {
      nextErrors.next = `Use at most ${LIMITS.passwordMax} characters.`;
    }
    if (confirm !== next) nextErrors.confirm = 'Passwords do not match.';
    setErrors(nextErrors);
    setFormError(null);
    if (
      !current ||
      next.length < LIMITS.passwordMin ||
      next.length > LIMITS.passwordMax ||
      confirm !== next
    ) {
      return;
    }

    setSubmitting(true);
    try {
      await auth.changePassword(current, next);
      toast.notify({
        variant: 'success',
        title: 'Password changed',
        message: 'Other devices have been signed out.',
      });
      onDone();
    } catch (error) {
      setFormError(errorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={(event) => void onSubmit(event)}>
      <SettingsGroup
        title="New password"
        footer="Your other sessions are signed out. This device stays signed in."
      >
        <div className="settings-form">
          <PasswordInput
            label="Current password"
            name="current-password"
            autoComplete="current-password"
            required
            value={current}
            error={errors.current}
            data-autofocus
            onChange={(event) => setCurrent(event.target.value)}
          />
          <PasswordInput
            label="New password"
            name="new-password"
            autoComplete="new-password"
            required
            value={next}
            hint={errors.next ? undefined : `At least ${LIMITS.passwordMin} characters.`}
            error={errors.next}
            onChange={(event) => setNext(event.target.value)}
          />
          <PasswordInput
            label="Confirm new password"
            name="confirm-new-password"
            autoComplete="new-password"
            required
            value={confirm}
            error={errors.confirm}
            onChange={(event) => setConfirm(event.target.value)}
          />
          {formError ? (
            <p className="form-error" role="alert">
              {formError}
            </p>
          ) : null}
        </div>
        <div className="settings-row settings-row--end">
          <Button onClick={onDone} disabled={submitting}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={submitting}>
            Change password
          </Button>
        </div>
      </SettingsGroup>
    </form>
  );
}

export function AccountSecurity() {
  const { push, pop } = useSettingsPages();

  return (
    <SettingsGroup
      title="Password"
      footer="You stay signed in on this device. Your other sessions are signed out."
    >
      <SettingsNavRow
        label="Change password…"
        onClick={() =>
          push({ title: 'Change password', content: <ChangePasswordForm onDone={pop} /> })
        }
      />
    </SettingsGroup>
  );
}
