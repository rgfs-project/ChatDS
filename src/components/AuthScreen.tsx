import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import { LIMITS } from '@shared/api';
import { useAuth } from '../state/auth';
import { errorMessage } from '../lib/errors';
import { cx } from '../lib/cn';
import { Button } from './ui/Button';
import { PasswordInput, TextInput } from './ui/Input';

type Mode = 'login' | 'register';

interface FieldErrors {
  username?: string;
  password?: string;
  confirm?: string;
}

function validate(
  username: string,
  password: string,
  confirm: string,
  register: boolean,
): FieldErrors {
  const errors: FieldErrors = {};
  const trimmed = username.trim();
  if (trimmed.length < LIMITS.usernameMin || trimmed.length > LIMITS.usernameMax) {
    errors.username = `Use ${LIMITS.usernameMin}–${LIMITS.usernameMax} characters.`;
  }
  if (password.length < LIMITS.passwordMin) {
    errors.password = `Use at least ${LIMITS.passwordMin} characters.`;
  } else if (password.length > LIMITS.passwordMax) {
    errors.password = `Use at most ${LIMITS.passwordMax} characters.`;
  }
  if (register && confirm !== password) {
    errors.confirm = 'Passwords do not match.';
  }
  return errors;
}

function hasErrors(errors: FieldErrors): boolean {
  return Boolean(errors.username || errors.password || errors.confirm);
}

export function AuthScreen() {
  const auth = useAuth();
  const [mode, setMode] = useState<Mode>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const registrationOpen = auth.registrationMode === 'open';
  const register = mode === 'register' && registrationOpen;

  useEffect(() => {
    document.getElementById('auth-heading')?.focus();
  }, []);

  useEffect(() => {
    if (!registrationOpen) setMode('login');
  }, [registrationOpen]);

  const switchMode = () => {
    setMode((current) => (current === 'login' ? 'register' : 'login'));
    setFieldErrors({});
    setFormError(null);
    setPassword('');
    setConfirm('');
  };

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const errors = validate(username, password, confirm, register);
    setFieldErrors(errors);
    setFormError(null);
    if (hasErrors(errors)) return;

    setSubmitting(true);
    try {
      if (register) await auth.register(username.trim(), password);
      else await auth.login(username.trim(), password);
    } catch (error) {
      setFormError(errorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="auth">
      <div className="auth__panel">
        <div className="auth__brand">ChatDS</div>
        <h1 className="auth__heading" id="auth-heading" tabIndex={-1}>
          {register ? 'Create your account' : 'Sign in to ChatDS'}
        </h1>
        <p className="auth__lead">
          {register
            ? 'Your workspace lives on this server. Choose a name and a strong password.'
            : 'Continue to your conversations. Everything stays on this server.'}
        </p>

        {auth.sessionExpired ? (
          <p className="auth__banner" role="status">
            Your session expired. Sign in again — your draft and place in the conversation are still
            here.
          </p>
        ) : null}
        {auth.sessionNotice ? (
          <p className="auth__banner" role="status">
            {auth.sessionNotice}
          </p>
        ) : null}
        {auth.sessionError ? (
          <div className="auth__banner auth__banner--error" role="alert">
            <span>{errorMessage(auth.sessionError)}</span>
            <Button
              size="sm"
              leadingIcon={<RefreshCw size={14} strokeWidth={1.8} aria-hidden="true" />}
              onClick={auth.retrySession}
            >
              Retry
            </Button>
          </div>
        ) : null}

        <form className="auth__form" onSubmit={(event) => void onSubmit(event)} noValidate>
          <TextInput
            label="Username"
            name="username"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            required
            value={username}
            error={fieldErrors.username}
            onChange={(event) => setUsername(event.target.value)}
          />
          <PasswordInput
            label="Password"
            name="password"
            autoComplete={register ? 'new-password' : 'current-password'}
            required
            value={password}
            hint={register ? `At least ${LIMITS.passwordMin} characters.` : undefined}
            error={fieldErrors.password}
            onChange={(event) => setPassword(event.target.value)}
          />
          {register ? (
            <PasswordInput
              label="Confirm password"
              name="confirm-password"
              autoComplete="new-password"
              required
              value={confirm}
              error={fieldErrors.confirm}
              onChange={(event) => setConfirm(event.target.value)}
            />
          ) : null}

          {formError ? (
            <p className="form-error" role="alert">
              {formError}
            </p>
          ) : null}

          <Button
            type="submit"
            variant="primary"
            size="md"
            loading={submitting}
            className="auth__submit"
          >
            {register ? 'Create account' : 'Sign in'}
          </Button>
        </form>

        {registrationOpen ? (
          <button type="button" className="auth__switch" onClick={switchMode}>
            {register ? (
              <>
                <ArrowLeft size={15} strokeWidth={1.8} aria-hidden="true" /> Back to sign in
              </>
            ) : (
              'Create an account'
            )}
          </button>
        ) : (
          <p className={cx('auth__closed')}>
            Registration is closed. Ask an administrator to create your account.
          </p>
        )}

        <p className="auth__footnote">Self-hosted · private by default</p>
      </div>
    </main>
  );
}
