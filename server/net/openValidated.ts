import http from 'node:http';
import https from 'node:https';
import type { IncomingMessage } from 'node:http';
import { AppError } from '../errors.js';
import { resolveEndpoint, type ResolvedEndpoint, type UrlPolicy } from '../providers/ssrf.js';

export interface OpenOptions {
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
  timeoutMs: number;
  unavailableMessage: string;
  timeoutMessage: string;
  cancelledError: () => Error;
}

export interface OpenResult {
  response: IncomingMessage;
  endpoint: ResolvedEndpoint;
  cancel: () => void;
}

/**
 * One outbound request to an address that passed SSRF validation.
 *
 * The socket lookup is pinned to the checked address, so DNS rebinding cannot
 * redirect the request after validation; redirects are never followed. Both the
 * provider client and the offline library use this, so there is one place where
 * that promise is kept.
 */
export async function openValidated(
  rawUrl: string,
  policy: UrlPolicy,
  options: OpenOptions,
  resolver?: Parameters<typeof resolveEndpoint>[2],
): Promise<OpenResult> {
  const endpoint = await resolveEndpoint(rawUrl, policy, resolver);
  const module = endpoint.url.protocol === 'https:' ? https : http;

  return new Promise((resolve, reject) => {
    let settled = false;
    let timedOut = false;
    let callerAborted = false;

    const request = module.request(
      {
        protocol: endpoint.url.protocol,
        hostname: endpoint.url.hostname,
        port: endpoint.url.port || (endpoint.url.protocol === 'https:' ? 443 : 80),
        path: `${endpoint.url.pathname}${endpoint.url.search}`,
        method: options.method,
        headers: { host: endpoint.url.host, ...options.headers },
        lookup: ((_hostname: string, _opts: unknown, callback: (...args: unknown[]) => void) => {
          callback(null, endpoint.address, endpoint.family);
        }) as unknown as import('node:net').LookupFunction,
        agent: false,
      },
      (response) => {
        if (settled) {
          response.resume();
          return;
        }
        settled = true;
        cleanup();
        resolve({ response, endpoint, cancel: () => request.destroy() });
      },
    );

    const timer = setTimeout(() => {
      timedOut = true;
      request.destroy();
    }, options.timeoutMs);

    const onAbort = (): void => {
      callerAborted = true;
      request.destroy();
    };
    options.signal?.addEventListener('abort', onAbort, { once: true });

    const cleanup = (): void => {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
    };

    request.on('error', (error) => {
      cleanup();
      if (settled) return;
      settled = true;
      if (callerAborted) {
        reject(options.cancelledError());
        return;
      }
      if (timedOut) return reject(new AppError('PROVIDER_TIMEOUT', options.timeoutMessage));
      if ((error as NodeJS.ErrnoException).code === 'ENOTFOUND') {
        return reject(new AppError('PROVIDER_UNAVAILABLE', 'The host was not found'));
      }
      return reject(new AppError('PROVIDER_UNAVAILABLE', options.unavailableMessage));
    });

    request.on('timeout', () => {
      timedOut = true;
      request.destroy();
    });

    if (options.body !== undefined) request.write(options.body);
    request.end();
  });
}
