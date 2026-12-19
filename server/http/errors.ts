import type { ErrorRequestHandler, Request, RequestHandler } from 'express';
import type { ApiErrorBody } from '../../shared/api.js';
import { AppError, isAppError } from '../errors.js';
import type { Logger } from '../logger.js';

export function notFoundHandler(): RequestHandler {
  return (_req, res) => {
    const body: ApiErrorBody = {
      error: { code: 'NOT_FOUND', message: 'Not found' },
    };
    res.status(404).json(body);
  };
}

export function errorHandler(logger: Logger): ErrorRequestHandler {
  return (error, req, res, next) => {
    if (res.headersSent) {
      next(error);
      return;
    }

    if (isAppError(error)) {
      if (error.code === 'RATE_LIMITED') {
        const retryAfter = error.details?.['retryAfterSeconds'];
        if (typeof retryAfter === 'number') res.setHeader('Retry-After', String(retryAfter));
      }
      if (error.status >= 500) {
        logger.warn('request failed', {
          path: req.path,
          method: req.method,
          code: error.code,
        });
      }
      res.status(error.status).json(error.toBody());
      return;
    }

    const candidate = error as { type?: string; status?: number } | null;
    if (candidate?.type === 'entity.too.large' || candidate?.status === 413) {
      res.status(413).json({
        error: { code: 'PAYLOAD_TOO_LARGE', message: 'The request body is too large' },
      } satisfies ApiErrorBody);
      return;
    }
    if (error instanceof SyntaxError && candidate?.type === 'entity.parse.failed') {
      res.status(400).json({
        error: { code: 'VALIDATION', message: 'Malformed JSON body' },
      } satisfies ApiErrorBody);
      return;
    }

    logger.error('unhandled request error', {
      path: req.path,
      method: req.method,
      err: error,
    });
    res.status(500).json({
      error: { code: 'INTERNAL', message: 'Internal server error' },
    } satisfies ApiErrorBody);
  };
}

export function requireSameOrigin(request: Request): void {
  const site = request.get('sec-fetch-site');
  if (site === 'same-origin' || site === 'none') return;
  const origin = request.get('origin');
  if (!origin) {
    // No Origin header and no fetch metadata: reject. Browsers always send one
    // for cross-origin state-changing requests.
    throw new AppError('CSRF_INVALID', 'Request origin could not be verified');
  }
  let host: string;
  try {
    host = new URL(origin).host;
  } catch {
    throw new AppError('CSRF_INVALID', 'Request origin could not be verified');
  }
  if (host !== request.get('host')) {
    throw new AppError('CSRF_INVALID', 'Request origin could not be verified');
  }
}
