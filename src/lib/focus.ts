const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
  '[contenteditable="true"]',
].join(',');

function isVisible(element: HTMLElement): boolean {
  if (element.hidden) return false;
  if (element.getAttribute('aria-hidden') === 'true') return false;
  if (element.closest('[inert]')) return false;
  const style = window.getComputedStyle(element);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  return element.getClientRects().length > 0;
}

export function getFocusable(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(isVisible);
}

export function focusFirst(
  container: HTMLElement | null,
  selector = '[data-autofocus]',
): HTMLElement | null {
  if (!container) return null;
  const preferred = container.querySelector<HTMLElement>(selector);
  const target =
    preferred && isVisible(preferred) ? preferred : (getFocusable(container)[0] ?? null);
  target?.focus();
  return target;
}

export function trapTabKey(event: KeyboardEvent, container: HTMLElement): void {
  if (event.key !== 'Tab') return;
  const focusable = getFocusable(container);
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (!first || !last) {
    event.preventDefault();
    container.focus();
    return;
  }
  const active = document.activeElement;
  const activeInside = active instanceof Node && container.contains(active);
  if (event.shiftKey) {
    if (!activeInside || active === first) {
      event.preventDefault();
      last.focus();
    }
    return;
  }
  if (!activeInside || active === last) {
    event.preventDefault();
    first.focus();
  }
}

export function focusById(id: string): void {
  const element = document.getElementById(id);
  if (element) element.focus();
}

export function focusMainHeading(): void {
  focusById('main-heading');
}

export function restoreFocus(element: HTMLElement | null | undefined): void {
  if (element?.isConnected) {
    element.focus();
  }
}

let inertDepth = 0;

/**
 * Marks the application root inert while a dialog / drawer is open. The modal
 * itself lives in a document.body portal, outside the inert subtree.
 */
export function lockBackground(): void {
  if (typeof document === 'undefined') return;
  inertDepth += 1;
  if (inertDepth === 1) {
    document.getElementById('root')?.setAttribute('inert', '');
  }
}

export function unlockBackground(): void {
  if (typeof document === 'undefined') return;
  inertDepth = Math.max(0, inertDepth - 1);
  if (inertDepth === 0) {
    document.getElementById('root')?.removeAttribute('inert');
  }
}

export const FocusManager = {
  focusFirst,
  focusMainHeading,
  getFocusable,
  restoreFocus,
  trapTabKey,
  lockBackground,
  unlockBackground,
};
