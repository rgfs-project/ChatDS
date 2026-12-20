// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import {
  anchorAt,
  readScrollAnchor,
  restoreAnchor,
  writeScrollAnchor,
} from '../../src/lib/scrollMemory';

afterEach(() => {
  window.sessionStorage.clear();
});

function rect(top: number, bottom: number): DOMRect {
  return {
    top,
    bottom,
    height: bottom - top,
    left: 0,
    right: 0,
    width: 0,
    x: 0,
    y: top,
    toJSON: () => ({}),
  } as DOMRect;
}

function turn(key: string, top: number, bottom: number): HTMLElement {
  const node = document.createElement('div');
  node.dataset['clientKey'] = key;
  node.getBoundingClientRect = () => rect(top, bottom);
  return node;
}

function transcript(...turns: HTMLElement[]) {
  const element = document.createElement('section');
  element.getBoundingClientRect = () => rect(100, 700);
  element.append(...turns);
  const calls: Array<{ top: number; behavior: string }> = [];
  element.scrollTo = ((options: ScrollToOptions) => {
    calls.push({ top: Number(options.top), behavior: String(options.behavior) });
  }) as typeof element.scrollTo;
  return { element, calls };
}

describe('scroll memory', () => {
  it('keeps a place per conversation and forgets it when cleared', () => {
    writeScrollAnchor('c1', { index: 2, offset: -12 });
    writeScrollAnchor('c2', { index: 0, offset: 40 });

    expect(readScrollAnchor('c1')).toEqual({ index: 2, offset: -12 });
    expect(readScrollAnchor('c2')).toEqual({ index: 0, offset: 40 });

    writeScrollAnchor('c1', null);
    expect(readScrollAnchor('c1')).toBeNull();
    expect(readScrollAnchor('c2')).toEqual({ index: 0, offset: 40 });
  });

  it('ignores a stored value it cannot trust', () => {
    window.sessionStorage.setItem('chatds.scroll:c3', 'not json');
    window.sessionStorage.setItem('chatds.scroll:c4', JSON.stringify({ index: 7, offset: 'up' }));
    window.sessionStorage.setItem('chatds.scroll:c5', JSON.stringify({ index: -1, offset: 0 }));
    window.sessionStorage.setItem('chatds.scroll:c6', JSON.stringify({ index: 1.5, offset: 0 }));

    expect(readScrollAnchor('c3')).toBeNull();
    expect(readScrollAnchor('c4')).toBeNull();
    expect(readScrollAnchor('c5')).toBeNull();
    expect(readScrollAnchor('c6')).toBeNull();
    expect(readScrollAnchor('never-stored')).toBeNull();
  });

  it('anchors to the first turn still on screen, not to a pixel offset', () => {
    const { element } = transcript(
      turn('a', 40, 90), // fully scrolled past
      turn('b', 200, 260), // first one visible: its top is 100px into the view
      turn('c', 640, 700),
    );

    expect(anchorAt(element)).toEqual({ index: 1, offset: 100 });
  });

  it('puts that turn back where it was, in one frame', () => {
    const { element, calls } = transcript(turn('a', 40, 90), turn('b', 200, 260));

    const restored = restoreAnchor(element, { index: 1, offset: 0 });

    expect(restored).toBe(true);
    expect(calls).toEqual([{ top: 100, behavior: 'auto' }]);
  });

  it('survives the reload that renames every turn', () => {
    // A turn sent from this tab is keyed by a client id; after the reload the
    // same turn carries its stored id. Only its place is unchanged.
    const before = transcript(turn('client-1', 40, 90), turn('client-2', 200, 260));
    const anchor = anchorAt(before.element);
    expect(anchor).toEqual({ index: 1, offset: 100 });

    const after = transcript(turn('server-1', 40, 90), turn('server-2', 260, 320));
    expect(restoreAnchor(after.element, anchor!)).toBe(true);
    // 260px into the viewport, held where it was 100px into the viewport.
    expect(after.calls).toEqual([{ top: 60, behavior: 'auto' }]);
  });

  it('does nothing when the turn it remembers is gone', () => {
    const { element, calls } = transcript(turn('a', 40, 90));

    expect(restoreAnchor(element, { index: 9, offset: 0 })).toBe(false);
    expect(calls).toEqual([]);
  });
});
