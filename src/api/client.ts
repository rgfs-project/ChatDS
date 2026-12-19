import { ERROR_CODES } from '@shared/api';
import type { ApiErrorBody, AttachmentDto, ErrorCode } from '@shared/api';

export type ClientErrorCode = ErrorCode | 'NETWORK' | 'ABORTED' | 'STALE' | 'UNKNOWN';

export class ApiError extends Error {
  readonly code: ClientErrorCode;
  readonly status: number;
  readonly details: Record<string, unknown> | undefined;

  constructor(
    code: ClientErrorCode,
    message: string,
    status = 0,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function isApiError(value: unknown): value is ApiError {
  return value instanceof ApiError;
}

export function isAbortError(value: unknown): boolean {
  return isApiError(value) && value.code === 'ABORTED';
}

export function isStaleError(value: unknown): boolean {
  return isApiError(value) && value.code === 'STALE';
}

export function asApiError(value: unknown): ApiError {
  if (value instanceof ApiError) return value;
  if (isAbortException(value)) return new ApiError('ABORTED', 'Request cancelled.');
  if (value instanceof Error) return new ApiError('UNKNOWN', value.message);
  return new ApiError('UNKNOWN', 'Something went wrong.');
}

function isAbortException(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    'name' in value &&
    (value as { name?: unknown }).name === 'AbortError'
  );
}

/* ------------------------------ session state ----------------------------- */

let csrfToken: string | null = null;
const unauthorizedListeners = new Set<() => void>();

export function setCsrfToken(token: string | null): void {
  csrfToken = token;
}

export function getCsrfToken(): string | null {
  return csrfToken;
}

/**
 * Notifies auth exactly once per state transition; AuthProvider is idempotent
 * and ignores 401s while the initial session check is still unknown.
 */
export function subscribeUnauthorized(listener: () => void): () => void {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

function notifyUnauthorized(): void {
  csrfToken = null;
  for (const listener of unauthorizedListeners) listener();
}

/* --------------------------------- requests -------------------------------- */

type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE' | 'PUT';

interface RequestConfig {
  method?: HttpMethod;
  body?: unknown;
  signal?: AbortSignal;
  csrf?: boolean;
  headers?: Record<string, string>;
}

const STATUS_FALLBACK: Partial<Record<number, ErrorCode>> = {
  400: 'VALIDATION',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
  422: 'VALIDATION',
  429: 'RATE_LIMITED',
  500: 'INTERNAL',
};

function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && (ERROR_CODES as readonly string[]).includes(value);
}

function errorFromText(status: number, text: string): ApiError {
  let code: ClientErrorCode = STATUS_FALLBACK[status] ?? 'UNKNOWN';
  let message = status ? `Request failed (${status}).` : 'Request failed.';
  let details: Record<string, unknown> | undefined;

  if (text) {
    try {
      const parsed: unknown = JSON.parse(text);
      if (parsed && typeof parsed === 'object' && 'error' in parsed) {
        const body = parsed as ApiErrorBody;
        if (isErrorCode(body.error?.code)) code = body.error.code;
        if (typeof body.error?.message === 'string' && body.error.message) {
          message = body.error.message;
        }
        if (body.error?.details && typeof body.error.details === 'object') {
          details = body.error.details;
        }
      }
    } catch {
      // A proxy or load balancer may return HTML; the status fallback is enough.
    }
  }

  return new ApiError(code, message, status, details);
}

async function request<T>(path: string, config: RequestConfig = {}): Promise<T> {
  const method = config.method ?? 'GET';
  const headers = new Headers(config.headers);
  headers.set('Accept', 'application/json');

  let body: BodyInit | undefined;
  if (config.body !== undefined) {
    if (typeof FormData !== 'undefined' && config.body instanceof FormData) {
      body = config.body;
    } else {
      headers.set('Content-Type', 'application/json');
      body = JSON.stringify(config.body);
    }
  }

  const needsCsrf = method !== 'GET' && config.csrf !== false;
  if (needsCsrf && csrfToken) {
    headers.set('X-CSRF-Token', csrfToken);
  }

  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers,
      body,
      credentials: 'same-origin',
      signal: config.signal,
    });
  } catch (error) {
    if (config.signal?.aborted || isAbortException(error)) {
      throw new ApiError('ABORTED', 'Request cancelled.');
    }
    throw new ApiError('NETWORK', 'Could not reach the server.');
  }

  if (!response.ok) {
    let text = '';
    try {
      text = await response.text();
    } catch {
      text = '';
    }
    const error = errorFromText(response.status, text);
    if (response.status === 401) notifyUnauthorized();
    throw error;
  }

  if (response.status === 204) {
    return undefined as T;
  }

  let text = '';
  try {
    text = await response.text();
  } catch {
    throw new ApiError('UNKNOWN', 'The server returned an unreadable response.', response.status);
  }

  if (!text) return undefined as T;

  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ApiError('UNKNOWN', 'The server returned an unreadable response.', response.status);
  }
}

/* ------------------------------- GET dedupe -------------------------------- */

const inflight = new Map<string, Promise<unknown>>();
const owners = new Map<string, AbortController>();
const ownerPaths = new Map<string, string>();
const sequences = new Map<string, number>();

export interface GetOptions {
  signal?: AbortSignal;
  /** Logical request owner; a newer request with the same owner aborts the old one. */
  owner?: string;
}

/**
 * A single shared GET path:
 * - identical in-flight GETs share one request (dedupe);
 * - a newer request for the same owner aborts the previous one;
 * - a response that is older than the latest request for its path is rejected
 *   (INV-23), so it can never overwrite newer state.
 */
export function apiGet<T>(path: string, options: GetOptions = {}): Promise<T> {
  const existing = inflight.get(path);
  if (existing) return existing as Promise<T>;

  if (options.owner) {
    const previous = owners.get(options.owner);
    if (previous) {
      previous.abort();
      const previousPath = ownerPaths.get(options.owner);
      if (previousPath) inflight.delete(previousPath);
    }
  }

  const controller = new AbortController();
  if (options.owner) {
    owners.set(options.owner, controller);
    ownerPaths.set(options.owner, path);
  }

  const external = options.signal;
  const abortFromExternal = () => {
    inflight.delete(path);
    controller.abort();
  };
  if (external) {
    if (external.aborted) controller.abort();
    else external.addEventListener('abort', abortFromExternal, { once: true });
  }

  const sequence = (sequences.get(path) ?? 0) + 1;
  sequences.set(path, sequence);

  const promise = request<T>(path, { method: 'GET', signal: controller.signal })
    .then((data) => {
      if (controller.signal.aborted) throw new ApiError('ABORTED', 'Request cancelled.');
      if ((sequences.get(path) ?? 0) !== sequence) {
        throw new ApiError('STALE', 'A newer response is already displayed.');
      }
      return data;
    })
    .finally(() => {
      external?.removeEventListener('abort', abortFromExternal);
      inflight.delete(path);
      if (options.owner && owners.get(options.owner) === controller) {
        owners.delete(options.owner);
        ownerPaths.delete(options.owner);
      }
    });

  inflight.set(path, promise);
  return promise;
}

export interface SendOptions {
  signal?: AbortSignal;
  csrf?: boolean;
}

export function apiSend<T>(
  path: string,
  method: Exclude<HttpMethod, 'GET'>,
  body?: unknown,
  options: SendOptions = {},
): Promise<T> {
  return request<T>(path, {
    method,
    body,
    signal: options.signal,
    csrf: options.csrf,
  });
}

/* -------------------------------- uploads --------------------------------- */

export interface UploadOptions {
  signal?: AbortSignal;
  onProgress?: (percent: number) => void;
}

/**
 * Multipart upload with progress. XMLHttpRequest is used because fetch cannot
 * report upload progress; it still uses the same CSRF + 401 handling.
 */
export function uploadAttachment(file: File, options: UploadOptions = {}): Promise<AttachmentDto> {
  return new Promise<AttachmentDto>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let settled = false;

    const finish = (action: () => void) => {
      if (settled) return;
      settled = true;
      options.signal?.removeEventListener('abort', onAbort);
      action();
    };

    const onAbort = () => xhr.abort();

    xhr.open('POST', '/api/attachments');
    xhr.withCredentials = true;
    if (csrfToken) xhr.setRequestHeader('X-CSRF-Token', csrfToken);
    xhr.setRequestHeader('Accept', 'application/json');

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        options.onProgress?.(Math.min(100, Math.round((event.loaded / event.total) * 100)));
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const parsed = JSON.parse(xhr.responseText) as AttachmentDto;
          finish(() => resolve(parsed));
        } catch {
          finish(() => reject(new ApiError('UNKNOWN', 'The upload response was unreadable.')));
        }
        return;
      }
      if (xhr.status === 401) notifyUnauthorized();
      const error = errorFromText(xhr.status, xhr.responseText);
      finish(() => reject(error));
    };

    xhr.onerror = () => {
      finish(() => reject(new ApiError('NETWORK', 'The upload failed. Check your connection.')));
    };
    xhr.onabort = () => {
      finish(() => reject(new ApiError('ABORTED', 'Upload cancelled.')));
    };
    xhr.ontimeout = () => {
      finish(() => reject(new ApiError('NETWORK', 'The upload timed out.')));
    };

    if (options.signal) {
      if (options.signal.aborted) {
        reject(new ApiError('ABORTED', 'Upload cancelled.'));
        return;
      }
      options.signal.addEventListener('abort', onAbort, { once: true });
    }

    const form = new FormData();
    form.append('file', file, file.name);
    xhr.send(form);
  });
}
