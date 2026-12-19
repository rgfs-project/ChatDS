export const SCROLL_BOTTOM_THRESHOLD = 48;

/**
 * Space reserved after the last turn so the newest user message can rest at
 * the top of the transcript while its reply streams, without moving the view.
 * Never negative.
 */
export function computeSpacerHeight(
  viewportHeight: number,
  userMessageHeight: number,
  replyHeight: number,
): number {
  const viewport = Number.isFinite(viewportHeight) ? Math.max(0, viewportHeight) : 0;
  const user = Number.isFinite(userMessageHeight) ? Math.max(0, userMessageHeight) : 0;
  const reply = Number.isFinite(replyHeight) ? Math.max(0, replyHeight) : 0;
  return Math.max(0, Math.round(viewport - user - reply));
}

export function isNearBottom(element: HTMLElement, threshold = SCROLL_BOTTOM_THRESHOLD): boolean {
  const remaining = element.scrollHeight - element.scrollTop - element.clientHeight;
  return remaining <= threshold;
}

export function scrollToBottom(element: HTMLElement, behavior: ScrollBehavior = 'auto'): void {
  element.scrollTo({ top: element.scrollHeight, behavior });
}

/** True when the element (or one of its ancestors) can be scrolled. */
export function isScrollable(element: HTMLElement): boolean {
  return element.scrollHeight > element.clientHeight + 1;
}
