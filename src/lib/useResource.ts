import { useEffect, useState } from 'react';
import { apiGet, asApiError, getCsrfToken, isAbortError, isStaleError } from '../api/client';
import type { ApiError } from '../api/client';

export type ResourceStatus = 'loading' | 'success' | 'error';

export interface Resource<T> {
  status: ResourceStatus;
  data: T | null;
  error: ApiError | null;
  refreshing: boolean;
  reload: () => void;
}

interface ResourceState<T> {
  path: string | null;
  status: ResourceStatus;
  data: T | null;
  error: ApiError | null;
  refreshing: boolean;
}

interface CachedEntry {
  data: unknown;
  /** The session that fetched it: another account must not read these rows. */
  session: string | null;
}

/**
 * The last good answer per path, so a section that is opened again paints its
 * rows in the first frame instead of an empty pane, then refreshes behind them.
 * Keyed by path; dropped as soon as the session's CSRF token changes.
 */
const CACHE_LIMIT = 24;
const cache = new Map<string, CachedEntry>();

function readCache<T>(path: string): T | null {
  const entry = cache.get(path);
  if (!entry) return null;
  if (entry.session !== getCsrfToken()) {
    cache.delete(path);
    return null;
  }
  return entry.data as T;
}

function writeCache(path: string, data: unknown): void {
  if (cache.size >= CACHE_LIMIT && !cache.has(path)) {
    const oldest = cache.keys().next();
    if (!oldest.done) cache.delete(oldest.value);
  }
  cache.delete(path);
  cache.set(path, { data, session: getCsrfToken() });
}

function initialState<T>(path: string | null): ResourceState<T> {
  if (!path) {
    return { path: null, status: 'success', data: null, error: null, refreshing: false };
  }
  const known = readCache<T>(path);
  return known === null
    ? { path, status: 'loading', data: null, error: null, refreshing: false }
    : { path, status: 'success', data: known, error: null, refreshing: true };
}

/**
 * Explicit loading/error state for a single GET. The request layer owns the
 * AbortController; a superseding path or unmount aborts this request.
 */
export function useResource<T>(path: string | null): Resource<T> {
  const [nonce, setNonce] = useState(0);
  const [state, setState] = useState<ResourceState<T>>(() => initialState<T>(path));

  useEffect(() => {
    if (!path) {
      setState({ path: null, status: 'success', data: null, error: null, refreshing: false });
      return;
    }
    const controller = new AbortController();
    setState((previous) => {
      // A cached answer for this path, or this path's own rows, stay on screen
      // while the refresh runs. Another path's rows never do.
      const data = readCache<T>(path) ?? (previous.path === path ? previous.data : null);
      return {
        path,
        status: data === null ? 'loading' : 'success',
        data,
        error: null,
        refreshing: data !== null,
      };
    });

    apiGet<T>(path, { signal: controller.signal })
      .then((data) => {
        if (controller.signal.aborted) return;
        writeCache(path, data);
        setState({ path, status: 'success', data, error: null, refreshing: false });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbortError(error) || isStaleError(error)) return;
        setState({
          path,
          status: 'error',
          data: null,
          error: asApiError(error),
          refreshing: false,
        });
      });

    return () => controller.abort();
  }, [path, nonce]);

  return {
    status: state.status,
    data: state.data,
    error: state.error,
    refreshing: state.refreshing,
    reload: () => setNonce((value) => value + 1),
  };
}
