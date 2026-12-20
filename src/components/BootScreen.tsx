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
 *
 * Nothing on this screen animates or fades: a slow boot must not flicker, and
 * a fast one must not paint a wordmark that is gone two frames later.
 */
export function BootScreen() {
  const auth = useAuth();
  // A reload against a warm server is over inside two frames. Holding the
  // wordmark back means that case paints only the canvas the page already had.
  const brand = useDelayedFlag(true, 250);
  // A restart is a blink; name the wait only once it is worth naming, then
  // offer the way out for the case where it is not a blink after all.
  const waiting = useDelayedFlag(auth.sessionUnreachable, 1200);
  const stuck = useDelayedFlag(auth.sessionUnreachable, 8000);

  return (
    <main className="boot-screen" aria-busy={!stuck}>
      {brand ? <h1 className="boot-screen__brand">ChatDS</h1> : null}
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
