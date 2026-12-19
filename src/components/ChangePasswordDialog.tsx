import { useState } from 'react';
import type { FormEvent } from 'react';
import { LIMITS } from '@shared/api';
import { useAuth } from '../state/auth';
import { useToast } from '../state/toast';
import { errorMessage } from '../lib/errors';
import { Button } from './ui/Button';
import { PasswordInput } from './ui/Input';
import { Modal } from './ui/Modal';

interface FieldErrors {
  current?: string;
  next?: string;
  confirm?: string;
}

export function ChangePasswordDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const auth = useAuth();
  const toast = useToast();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const reset = () => {
    setCurrent('');
    setNext('');
    setConfirm('');
    setErrors({});
    setFormError(null);
  };

  const close = () => {
    if (submitting) return;
    reset();
    onClose();
  };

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
      reset();
      onClose();
    } catch (error) {
      setFormError(errorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={close}
      title="Change password"
      description="You will stay signed in on this device. Your other sessions are signed out."
      size="sm"
      footer={
        <div className="modal__actions">
          <Button onClick={close} disabled={submitting}>
            Cancel
          </Button>
          <Button type="submit" form="change-password-form" variant="primary" loading={submitting}>
            Change password
          </Button>
        </div>
      }
    >
      <form
        id="change-password-form"
        className="form-stack"
        onSubmit={(event) => void onSubmit(event)}
      >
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
          hint={`At least ${LIMITS.passwordMin} characters.`}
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
      </form>
    </Modal>
  );
}
