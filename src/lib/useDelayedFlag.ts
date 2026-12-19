import { useEffect, useState } from 'react';

/**
 * True only once `active` has stayed true for `delayMs`. Used to keep fast
 * transitions from painting a loading state that disappears a frame later.
 */
export function useDelayedFlag(active: boolean, delayMs: number): boolean {
  const [elapsed, setElapsed] = useState(false);

  useEffect(() => {
    if (!active) {
      setElapsed(false);
      return;
    }
    const timer = window.setTimeout(() => setElapsed(true), delayMs);
    return () => window.clearTimeout(timer);
  }, [active, delayMs]);

  return active && elapsed;
}
