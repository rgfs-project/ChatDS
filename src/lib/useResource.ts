import { useEffect, useState } from 'react';
import type { ApiError } from '../api/client';
import { apiGet, asApiError, isAbortError, isStaleError } from '../api/client';

export type ResourceStatus = 'loading' | 'success' | 'error';

export interface Resource<T> {
  status: ResourceStatus;
  data: T | null;
  error: ApiError | null;
  refreshing: boolean;
  reload: () => void;
}

/**
 * Explicit loading/error state for a single GET. The request layer owns the
 * AbortController; a superseding path or unmount aborts this request.
 */
export function useResource<T>(path: string | null): Resource<T> {
  const [nonce, setNonce] = useState(0);
  const [state, setState] = useState<{
    status: ResourceStatus;
    data: T | null;
    error: ApiError | null;
    refreshing: boolean;
  }>({ status: path ? 'loading' : 'success', data: null, error: null, refreshing: false });

  useEffect(() => {
    if (!path) {
      setState({ status: 'success', data: null, error: null, refreshing: false });
      return;
    }
    const controller = new AbortController();
    setState((previous) => ({
      status: previous.data ? 'success' : 'loading',
      data: previous.data,
      error: null,
      refreshing: Boolean(previous.data),
    }));

    apiGet<T>(path, { signal: controller.signal })
      .then((data) => {
        if (controller.signal.aborted) return;
        setState({ status: 'success', data, error: null, refreshing: false });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbortError(error) || isStaleError(error)) return;
        setState({ status: 'error', data: null, error: asApiError(error), refreshing: false });
      });

    return () => controller.abort();
  }, [path, nonce]);

  return {
    ...state,
    reload: () => setNonce((value) => value + 1),
  };
}
