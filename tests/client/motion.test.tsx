// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { usePrefersReducedMotion } from '../../src/lib/useMediaQuery';

function installMatchMedia(initial: boolean) {
  const state = { matches: initial };
  const listeners = new Set<() => void>();

  const media = {
    get matches() {
      return state.matches;
    },
    media: '(prefers-reduced-motion: reduce)',
    onchange: null,
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
    addListener: (listener: () => void) => listeners.add(listener),
    removeListener: (listener: () => void) => listeners.delete(listener),
    dispatchEvent: () => false,
  };

  window.matchMedia = vi.fn(() => media) as unknown as typeof window.matchMedia;

  return {
    notify(matches: boolean) {
      state.matches = matches;
      for (const listener of listeners) listener();
    },
    listenerCount: () => listeners.size,
  };
}

afterEach(cleanup);

function readCss(name: string): string {
  return readFileSync(resolve(process.cwd(), 'src', 'styles', name), 'utf8');
}

describe('reduced motion preference (INV-31)', () => {
  it('follows the media query and reacts to changes', () => {
    const media = installMatchMedia(true);
    const { result } = renderHook(() => usePrefersReducedMotion());

    expect(result.current).toBe(true);

    act(() => media.notify(false));
    expect(result.current).toBe(false);

    act(() => media.notify(true));
    expect(result.current).toBe(true);
  });

  it('removes its media listener on unmount', () => {
    const media = installMatchMedia(false);
    const { unmount } = renderHook(() => usePrefersReducedMotion());

    const before = media.listenerCount();
    unmount();

    expect(before).toBeGreaterThan(0);
    expect(media.listenerCount()).toBe(0);
  });

  it('neutralises animation, transitions and the thinking shimmer in CSS', () => {
    const responsive = readCss('responsive.css');
    const tokens = readCss('tokens.css');

    expect(responsive).toContain('@media (prefers-reduced-motion: reduce)');
    expect(responsive).toMatch(/animation-duration:\s*0\.01ms\s*!important/);
    expect(responsive).toMatch(/transition-duration:\s*0\.01ms\s*!important/);
    expect(responsive).toContain('.thinking-shimmer');
    expect(responsive).toMatch(/\.thinking-shimmer\s*\{[^}]*animation:\s*none\s*!important/);

    expect(tokens).toContain('@media (prefers-reduced-motion: reduce)');
    expect(tokens).toMatch(/--duration-fast:\s*0ms/);
  });

  it('never fades a dialog in over the app it covers', () => {
    const overlays = readCss('overlays.css');

    // A settings or admin deep link paints with the dialog already open. An
    // entrance transition would dim the whole app for a handful of frames
    // before the reader can see the panel they asked for.
    expect(overlays).not.toMatch(/\.modal-backdrop\s*\{[^}]*animation:/);
    expect(overlays).not.toMatch(/\.modal\s*\{[^}]*animation:/);
    expect(overlays).not.toContain('@keyframes modal-in');
    // Dismissals still leave rather than vanish.
    expect(overlays).toMatch(/\.modal\.is-closing\s*\{[^}]*transition:/);
  });
});
