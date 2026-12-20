// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { AdminLoading } from '../../src/components/admin/AdminShared';

afterEach(cleanup);

describe('admin section loading', () => {
  it('paints its rows at once, so a cold section is never an empty pane', () => {
    const { container } = render(<AdminLoading label="Loading users" rows={2} />);

    // The heading is already on screen by the time this paints; the body must
    // not be a hole under it, even for the one frame the request takes.
    expect(container.querySelectorAll('.admin-loading__row')).toHaveLength(2);
    expect(container.querySelectorAll('.skeleton').length).toBeGreaterThan(0);
    expect(screen.getByRole('status')).toHaveTextContent('Loading users');
  });

  it('keeps the status announced for screen readers while the rows show', () => {
    render(<AdminLoading label="Loading audit log" rows={4} />);

    expect(screen.getByRole('status')).toHaveTextContent('Loading audit log');
    expect(screen.getByRole('status')).toHaveAttribute('aria-live', 'polite');
  });
});
