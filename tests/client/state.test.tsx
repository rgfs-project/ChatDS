// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { ApiError, apiGet } from '../../src/api/client';
import { useResource } from '../../src/lib/useResource';

afterEach(cleanup);

interface Pending {
  path: string;
  resolve: (body: unknown) => void;
}

function installFetch() {
  const pending: Pending[] = [];

  const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    return new Promise<Response>((resolve, reject) => {
      pending.push({
        path,
        resolve: (body) =>
          resolve({
            ok: true,
            status: 200,
            text: async () => JSON.stringify(body),
          } as unknown as Response),
      });
      init?.signal?.addEventListener('abort', () => {
        const error = new Error('The operation was aborted.');
        error.name = 'AbortError';
        reject(error);
      });
    });
  });

  vi.stubGlobal('fetch', fetchMock);

  return {
    fetchMock,
    forPath: (path: string) => pending.filter((entry) => entry.path === path),
  };
}

describe('request layer supersession (INV-23)', () => {
  it('deduplicates identical in-flight GETs into one request', async () => {
    const { fetchMock, forPath } = installFetch();

    const first = apiGet<{ id: string }>('/api/dedupe');
    const second = apiGet<{ id: string }>('/api/dedupe');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    forPath('/api/dedupe')[0]?.resolve({ id: 'one' });

    await expect(first).resolves.toEqual({ id: 'one' });
    await expect(second).resolves.toEqual({ id: 'one' });
  });

  it('aborts the previous owner request when the owner moves on', async () => {
    const { fetchMock, forPath } = installFetch();

    const superseded = apiGet<{ id: string }>('/api/conversations/one', {
      owner: 'conversation',
    });
    const newest = apiGet<{ id: string }>('/api/conversations/two', { owner: 'conversation' });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    await expect(superseded).rejects.toMatchObject({ code: 'ABORTED' });

    forPath('/api/conversations/two')[0]?.resolve({ id: 'two' });
    await expect(newest).resolves.toEqual({ id: 'two' });
  });

  it('never lets an older resource response replace newer data', async () => {
    const { forPath } = installFetch();

    const { result, rerender } = renderHook(
      ({ path }: { path: string }) => useResource<{ name: string }>(path),
      { initialProps: { path: '/api/older' } },
    );

    await waitFor(() => expect(forPath('/api/older')).toHaveLength(1));

    rerender({ path: '/api/newer' });
    await waitFor(() => expect(forPath('/api/newer')).toHaveLength(1));

    forPath('/api/newer')[0]?.resolve({ name: 'newer' });
    await waitFor(() => expect(result.current.data).toEqual({ name: 'newer' }));

    // The superseded request settles late; its data must not be displayed.
    forPath('/api/older')[0]?.resolve({ name: 'older' });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(result.current.data).toEqual({ name: 'newer' });
    expect(result.current.status).toBe('success');
    expect(result.current.error).toBeNull();
  });

  it('surfaces a typed ApiError when the server rejects a request', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: false,
        status: 404,
        text: async () =>
          JSON.stringify({
            error: { code: 'NOT_FOUND', message: 'Conversation not found.' },
          }),
      })) as unknown as typeof fetch,
    );

    const failure = apiGet('/api/missing');

    await expect(failure).rejects.toBeInstanceOf(ApiError);
    await expect(failure).rejects.toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
      message: 'Conversation not found.',
    });
  });
});
