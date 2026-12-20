import { RefreshCw } from 'lucide-react';
import { useDelayedFlag } from '../lib/useDelayedFlag';
import { useAuth } from '../state/auth';
import { cx } from '../lib/cn';
import { Button } from './ui/Button';

/**
 * The boot sequence answers one question: can the reader type yet? While the
 * session check has no answer — a dev server restarting under a reload, a
 * laptop waking, a slow proxy — the wordmark stays and says what it waits for.
 * Handing over to the sign-in form there would claim a sign-out the server
 * never reported, so that only happens on an answer.
 */
export function BootScreen() {
  const auth = useAuth();
  // A restart is over in a blink: stay silent until the wait is worth naming,
  // then offer the way out for the case where it is not a blink.
  const waiting = useDelayedFlag(auth.sessionUnreachable, 1200);
  const stuck = useDelayedFlag(auth.sessionUnreachable, 8000);

  return (
    <main className="boot-screen" aria-busy={!stuck}>
      <h1 className="boot-screen__brand">ChatDS</h1>
      <p
        className={cx('boot-screen__note', !waiting && 'sr-only')}
        role="status"
        aria-live="polite"
      >
        {waiting ? 'Waiting for the server…' : 'Loading ChatDS…'}
      </p>
      {stuck ? (
        <Button
          size="sm"
          leadingIcon={<RefreshCw size={16} strokeWidth={1.8} aria-hidden="true" />}
          onClick={auth.retrySession}
        >
          Retry
        </Button>
      ) : null}
    </main>
  );
}
