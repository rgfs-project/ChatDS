import { describe, expect, it } from 'vitest';
import { cutScrollTo, isNearBottom } from '../../src/lib/scroll';
import { thinkingDuration, thoughtLabel } from '../../src/lib/thought';

describe('isNearBottom', () => {
  it('detects the bottom within the threshold', () => {
    const element = { scrollHeight: 1000, scrollTop: 700, clientHeight: 260 } as HTMLElement;
    expect(isNearBottom(element)).toBe(true);
    expect(isNearBottom(element, 10)).toBe(false);
  });
});

describe('reasoning labels', () => {
  it('rounds thought durations to whole seconds with a one second floor', () => {
    expect(thoughtLabel(2_100)).toBe('Thought for 2s');
    expect(thoughtLabel(400)).toBe('Thought for 1s');
    expect(thoughtLabel(61_000)).toBe('Thought for 61s');
  });

  it('measures the thinking duration from timestamps', () => {
    const startedAt = '2024-05-01T10:00:00.000Z';
    expect(thinkingDuration(startedAt, '2024-05-01T10:00:03.500Z')).toBe(3500);
    expect(thinkingDuration(startedAt, null, new Date('2024-05-01T10:00:02.000Z').getTime())).toBe(
      2000,
    );
  });

  it('is defensive about malformed timestamps', () => {
    expect(thinkingDuration('not-a-date', '2024-05-01T10:00:00.000Z')).toBe(0);
    expect(thinkingDuration('2024-05-01T10:00:00.000Z', 'nope')).toBe(0);
  });
});

describe('cutScrollTo', () => {
  it('lands on the turn instead of sliding the transcript to it', () => {
    const calls: Array<{ top: number; behavior: string }> = [];
    const element = {
      scrollTo: (options: ScrollToOptions) =>
        calls.push({
          top: Number(options.top),
          behavior: String(options.behavior),
        }),
    };

    cutScrollTo(element as unknown as HTMLElement, 640.4);

    // A smooth scroll moves every message for half a second and reads as a
    // flicker, so this must never ask for one.
    expect(calls).toEqual([{ top: 640, behavior: 'auto' }]);
  });

  it('never asks to scroll above the top', () => {
    const calls: Array<{ top: number }> = [];
    const element = {
      scrollTo: (options: ScrollToOptions) => calls.push({ top: Number(options.top) }),
    };

    cutScrollTo(element as unknown as HTMLElement, -40);

    expect(calls).toEqual([{ top: 0 }]);
  });
});
