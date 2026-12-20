// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { AdminLoading } from '../../src/components/admin/AdminShared';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('admin section loading', () => {
  it('paints no skeleton rows for a section that answers in a blink', () => {
    const { container } = render(<AdminLoading label="Loading users" />);

    // The status is announced at once; the grey rows are held back.
    expect(screen.getByRole('status')).toHaveTextContent('Loading users');
    expect(container.querySelectorAll('.skeleton')).toHaveLength(0);
  });

  it('still shows the rows when the section really is slow', async () => {
    const { container } = render(<AdminLoading label="Loading users" rows={2} />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });

    expect(container.querySelectorAll('.admin-loading__row')).toHaveLength(2);
    expect(container.querySelectorAll('.skeleton').length).toBeGreaterThan(0);
  });
});
