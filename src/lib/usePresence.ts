import { useEffect, useState } from 'react';

/**
 * Keeps an overlay mounted for a short exit transition. The visual transition
 * itself is CSS and is disabled by prefers-reduced-motion.
 */
export function usePresence(open: boolean, duration = 140): { mounted: boolean; closing: boolean } {
  const [mounted, setMounted] = useState(open);
  const [closing, setClosing] = useState(false);

  useEffect(() => {
    if (open) {
      setMounted(true);
      setClosing(false);
      return;
    }
    if (!mounted) return;
    setClosing(true);
    const timer = window.setTimeout(() => {
      setClosing(false);
      setMounted(false);
    }, duration);
    return () => window.clearTimeout(timer);
  }, [open, mounted, duration]);

  return { mounted, closing };
}
