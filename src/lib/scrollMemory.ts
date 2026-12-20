import { cutScrollTo } from './scroll';

/**
 * Where the reader had got to in a conversation, kept across a reload.
 *
 * A transcript nobody has scrolled starts at the bottom, so refreshing halfway
 * through a long answer threw the reader to the newest line — thousands of
 * pixels from the one they were on.
 *
 * The saved thing is a turn, not a pixel offset: `scrollTop` only means the same
 * position if the transcript lays out to exactly the same height, and it never
 * does — a web font arrives, an image decodes, the tail spacer is rebuilt
 * against the new viewport. So the anchor is the first turn still on screen and
 * how far its top sits above the viewport's, which survives a reflow.
 *
 * A turn is named by its place in the transcript, not by an id: messages only
 * ever append, so the place is stable, while the id a message carries is not —
 * a turn sent from this tab is shown under a client id until the reload, and
 * under its stored id afterwards. An id-based anchor would miss exactly the
 * reload it exists for.
 *
 * Session storage, deliberately: a reload is the case this exists for. A tab
 * opened tomorrow is not resuming anything and should start at the newest line.
 */

const KEY_PREFIX = 'chatds.scroll:';

export interface ScrollAnchor {
  /** Position of the first turn still on screen, counting from the top. */
  index: number;
  /** How far that turn's top sits above the viewport's top, in pixels. */
  offset: number;
}

function storageKey(conversationId: string): string {
  return `${KEY_PREFIX}${conversationId}`;
}

export function readScrollAnchor(conversationId: string): ScrollAnchor | null {
  try {
    const raw = window.sessionStorage.getItem(storageKey(conversationId));
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const { index, offset } = parsed as Record<string, unknown>;
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0) return null;
    if (typeof offset !== 'number' || !Number.isFinite(offset)) return null;
    return { index, offset };
  } catch {
    return null;
  }
}

export function writeScrollAnchor(conversationId: string, anchor: ScrollAnchor | null): void {
  try {
    if (anchor === null) window.sessionStorage.removeItem(storageKey(conversationId));
    else window.sessionStorage.setItem(storageKey(conversationId), JSON.stringify(anchor));
  } catch {
    // Storage unavailable: the transcript simply opens at the bottom.
  }
}

function turns(element: HTMLElement): HTMLElement[] {
  return [...element.querySelectorAll<HTMLElement>('[data-client-key]')];
}

/** The first turn still on screen, and how far its top sits above the viewport's. */
export function anchorAt(element: HTMLElement): ScrollAnchor | null {
  const viewportTop = element.getBoundingClientRect().top;
  const list = turns(element);
  for (const [index, turn] of list.entries()) {
    if (turn.getBoundingClientRect().bottom <= viewportTop + 1) continue;
    return { index, offset: Math.round(turn.getBoundingClientRect().top - viewportTop) };
  }
  return null;
}

/** Puts an anchored turn back where the reader left it; false if it is gone. */
export function restoreAnchor(element: HTMLElement, anchor: ScrollAnchor): boolean {
  const turn = turns(element)[anchor.index];
  if (!turn) return false;
  const viewportTop = element.getBoundingClientRect().top;
  const delta = turn.getBoundingClientRect().top - viewportTop - anchor.offset;
  cutScrollTo(element, element.scrollTop + delta);
  return true;
}
