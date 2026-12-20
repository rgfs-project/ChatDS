// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { setCsrfToken } from '../../src/api/client';
import { useResource } from '../../src/lib/useResource';

interface Deferred {
  url: string;
  resolve: (body: unknown) => void;
}

function stubFetch() {
  const calls: Deferred[] = [];
  const fetchMock = vi.fn(
    (input: RequestInfo | URL) =>
      new Promise<Response>((resolve) => {
        calls.push({
          url: String(input),
          resolve: (body) =>
            resolve({
              ok: true,
              status: 200,
              text: async () => JSON.stringify(body),
            } as unknown as Response),
        });
      }),
  );
  vi.stubGlobal('fetch', fetchMock);
  return calls;
}

interface Rows {
  rows: string[];
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  setCsrfToken(null);
});

describe('resource cache (an opened section paints its rows again)', () => {
  it('starts from the last good answer and refreshes behind it', async () => {
    setCsrfToken('session-a');
    const calls = stubFetch();

    const first = renderHook(() => useResource<Rows>('/api/admin/cache/users'));
    expect(first.result.current.status).toBe('loading');

    calls[0]?.resolve({ rows: ['ada'] });
    await waitFor(() => expect(first.result.current.status).toBe('success'));
    first.unmount();

    const second = renderHook(() => useResource<Rows>('/api/admin/cache/users'));
    // The first frame already carries the rows: no empty pane between sections.
    expect(second.result.current.status).toBe('success');
    expect(second.result.current.data).toEqual({ rows: ['ada'] });
    expect(second.result.current.refreshing).toBe(true);

    calls[1]?.resolve({ rows: ['ada', 'grace'] });
    await waitFor(() => expect(second.result.current.data).toEqual({ rows: ['ada', 'grace'] }));
    expect(second.result.current.refreshing).toBe(false);
  });

  it('never shows one path the rows of another', async () => {
    setCsrfToken('session-a');
    const calls = stubFetch();

    const { result, rerender } = renderHook(
      ({ path }: { path: string }) => useResource<Rows>(path),
      {
        initialProps: { path: '/api/admin/cache/providers' },
      },
    );

    calls[0]?.resolve({ rows: ['provider'] });
    await waitFor(() => expect(result.current.data).toEqual({ rows: ['provider'] }));

    rerender({ path: '/api/admin/cache/models' });

    expect(result.current.status).toBe('loading');
    expect(result.current.data).toBeNull();
  });

  it('forgets the rows when the session changes', async () => {
    setCsrfToken('session-a');
    const calls = stubFetch();

    const first = renderHook(() => useResource<Rows>('/api/admin/cache/audit'));
    calls[0]?.resolve({ rows: ['one'] });
    await waitFor(() => expect(first.result.current.status).toBe('success'));
    first.unmount();

    // Reopened inside the same session, the rows are back at once.
    const again = renderHook(() => useResource<Rows>('/api/admin/cache/audit'));
    expect(again.result.current.status).toBe('success');
    again.unmount();

    // Another account signs in on this tab: its rows are not the previous one's.
    setCsrfToken('session-b');
    const second = renderHook(() => useResource<Rows>('/api/admin/cache/audit'));

    expect(second.result.current.status).toBe('loading');
    expect(second.result.current.data).toBeNull();
  });
});
