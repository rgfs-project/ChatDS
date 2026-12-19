import type { Request, RequestHandler } from 'express';
import { AppError } from '../errors.js';
import {
  SESSION_COOKIE,
  type SessionRecord,
  type SessionStore,
  safeEqual,
} from '../storage/sessions.js';
import type { UserRecord, UserStore } from '../storage/users.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      authUser?: UserRecord;
      authSession?: SessionRecord;
    }
  }
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export interface AuthDeps {
  users: UserStore;
  sessions: SessionStore;
}

export function cookieParser(): RequestHandler {
  return (request, _response, next) => {
    const header = request.headers.cookie;
    const cookies: Record<string, string> = {};
    if (header) {
      for (const part of header.split(';')) {
        const index = part.indexOf('=');
        if (index === -1) continue;
        const name = part.slice(0, index).trim();
        const value = part.slice(index + 1).trim();
        if (name.length === 0) continue;
        try {
          cookies[name] = decodeURIComponent(value);
        } catch {
          cookies[name] = value;
        }
      }
    }
    request.cookies = cookies;
    next();
  };
}

export function sessionCookie(request: Request): string | undefined {
  return request.cookies?.[SESSION_COOKIE];
}

/**
 * CSRF: a synchronizer token bound to the server-side session, required on every
 * state-changing route. Login and registration have no session yet, so those
 * routes use a same-origin check instead.
 */
export function createCsrfMiddleware(deps: AuthDeps, exemptPaths: Set<string>): RequestHandler {
  return async (request, _response, next) => {
    try {
      if (SAFE_METHODS.has(request.method) || exemptPaths.has(request.path)) {
        next();
        return;
      }
      const session = request.authSession ?? (await deps.sessions.get(sessionCookie(request)));
      if (!session) throw new AppError('UNAUTHENTICATED', 'Not signed in');
      const token = request.get('x-csrf-token');
      if (!token || !safeEqual(token, session.csrfToken)) {
        throw new AppError('CSRF_INVALID', 'Invalid CSRF token');
      }
      request.authSession = session;
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function createRequireAuth(deps: AuthDeps): RequestHandler {
  return async (request, _response, next) => {
    try {
      const session = request.authSession ?? (await deps.sessions.get(sessionCookie(request)));
      if (!session) throw new AppError('UNAUTHENTICATED', 'Not signed in');
      const user = await deps.users.get(session.userId);
      if (!user || user.status !== 'active') {
        await deps.sessions.destroyByHash(session.tokenHash);
        throw new AppError('UNAUTHENTICATED', 'Not signed in');
      }
      request.authSession = session;
      request.authUser = user;
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function requireAdmin(
  request: Request,
  _response: unknown,
  next: (error?: unknown) => void,
): void {
  if (!request.authUser) {
    next(new AppError('UNAUTHENTICATED', 'Not signed in'));
    return;
  }
  if (request.authUser.role !== 'admin') {
    next(new AppError('FORBIDDEN', 'Administrator access required'));
    return;
  }
  next();
}

export function currentUser(request: Request): UserRecord {
  if (!request.authUser) throw new AppError('UNAUTHENTICATED', 'Not signed in');
  return request.authUser;
}

export function clientIp(request: Request): string {
  return request.ip ?? request.socket.remoteAddress ?? 'unknown';
}
