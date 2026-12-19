import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import { getFocusable, lockBackground, restoreFocus, trapTabKey, unlockBackground } from './focus';

/**
 * Keeps keyboard focus inside an overlay, closes on Escape, and restores focus
 * to the previously active element when the overlay unmounts.
 *
 * The overlay must have `tabIndex={-1}` so it can receive focus when it has no
 * focusable children.
 */
export function useFocusTrap(
  containerRef: RefObject<HTMLElement | null>,
  active: boolean,
  onEscape: () => void,
): void {
  const escapeRef = useRef(onEscape);
  escapeRef.current = onEscape;

  useEffect(() => {
    if (!active) return;
    const container = containerRef.current;
    if (!container) return;

    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    lockBackground();

    const frame = window.requestAnimationFrame(() => {
      const preferred = container.querySelector<HTMLElement>('[data-autofocus]');
      const target = preferred ?? getFocusable(container)[0] ?? container;
      target.focus();
    });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        escapeRef.current();
        return;
      }
      trapTabKey(event, container);
    };

    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener('keydown', handleKeyDown, true);
      unlockBackground();
      restoreFocus(previous);
    };
  }, [active, containerRef]);
}
