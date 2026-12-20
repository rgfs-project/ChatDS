import { RefreshCw } from 'lucide-react';
import { useDelayedFlag } from '../lib/useDelayedFlag';
import { useAuth } from '../state/auth';
import { BootShell } from './BootShell';
import { Button } from './ui/Button';

/**
 * The boot sequence answers one question: can the reader type yet? While the
 * session check has no answer — a dev server restarting under a reload, a
 * laptop waking, a slow proxy — the app paints its own frame and says what it
 * waits for. Handing over to the sign-in form there would claim a sign-out the
 * server never reported, so that only happens on an answer.
 *
 * Nothing here animates or fades: a slow boot must not flicker, and a fast one
 * paints the same frame the document already showed.
 */
export function BootScreen() {
  const auth = useAuth();
  // A restart is a blink; name the wait only once it is worth naming, then
  // offer the way out for the case where it is not a blink after all.
  const waiting = useDelayedFlag(auth.sessionUnreachable, 1200);
  const stuck = useDelayedFlag(auth.sessionUnreachable, 8000);

  return (
    <BootShell message={waiting ? 'Waiting for the server…' : 'Loading ChatDS…'} visible={waiting}>
      {stuck ? (
        <Button
          size="sm"
          leadingIcon={<RefreshCw size={16} strokeWidth={1.8} aria-hidden="true" />}
          onClick={auth.retrySession}
        >
          Retry
        </Button>
      ) : null}
    </BootShell>
  );
}
