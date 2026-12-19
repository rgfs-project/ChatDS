import { Router } from 'express';
import { AppError } from '../../errors.js';
import { clientIp, currentUser, sessionCookie } from '../auth.js';
import { requireSameOrigin } from '../errors.js';
import type { AppContext } from '../context.js';
import { sessionDto } from '../dto.js';
import { WINDOWS } from '../rateLimit.js';
import { changePasswordSchema, loginSchema, registerSchema, validateBody } from '../validate.js';
import { SESSION_COOKIE } from '../../storage/sessions.js';
import type { UserRecord } from '../../storage/users.js';

export function authRouter(ctx: AppContext): Router {
  const router = Router();

  const mode = (): Promise<'open' | 'closed'> => ctx.settings.registrationMode(ctx.config);

  const issue = async (user: UserRecord, response: import('express').Response): Promise<void> => {
    const issued = await ctx.sessions.create(user.id);
    response.cookie(SESSION_COOKIE, issued.token, ctx.sessions.cookieOptions());
    response.json(sessionDto(user, issued.record.csrfToken, await mode()));
  };

  router.get('/session', async (request, response) => {
    const session = await ctx.sessions.get(sessionCookie(request));
    const user = session ? await ctx.users.get(session.userId) : null;
    if (!user || user.status !== 'active') {
      response.json(sessionDto(null, null, await mode()));
      return;
    }
    response.json(sessionDto(user, session?.csrfToken ?? null, await mode()));
  });

  router.post('/login', async (request, response) => {
    requireSameOrigin(request);
    const body = validateBody(loginSchema, request.body);
    const ip = clientIp(request);
    ctx.rateLimiter.enforce(`login:ip:${ip}`, 5, WINDOWS.login);
    ctx.rateLimiter.enforce(`login:user:${body.username.toLowerCase()}`, 5, WINDOWS.login);

    const user = await ctx.users.findByUsername(body.username);
    const valid = user ? await ctx.users.verifyPassword(user, body.password) : false;
    if (!user || !valid || user.status !== 'active') {
      throw new AppError('UNAUTHENTICATED', 'Invalid username or password');
    }

    // Rotate: never reuse a pre-login session token (session fixation).
    const existing = await ctx.sessions.get(sessionCookie(request));
    if (existing) await ctx.sessions.destroyByHash(existing.tokenHash);
    await issue(user, response);
  });

  router.post('/register', async (request, response) => {
    requireSameOrigin(request);
    ctx.rateLimiter.enforce(`register:ip:${clientIp(request)}`, 3, WINDOWS.register);
    const registrationMode = await mode();
    if (registrationMode !== 'open') {
      throw new AppError('REGISTRATION_CLOSED', 'Registration is closed');
    }
    const body = validateBody(registerSchema, request.body);
    const user = await ctx.users.create({
      username: body.username,
      password: body.password,
      role: 'user',
    });
    response.status(201);
    await issue(user, response);
  });

  router.post('/logout', ctx.requireAuth, async (request, response) => {
    const session = request.authSession;
    if (session) await ctx.sessions.destroyByHash(session.tokenHash);
    response.clearCookie(SESSION_COOKIE, { path: '/' });
    response.status(204).end();
  });

  router.post('/password', ctx.requireAuth, async (request, response) => {
    const user = currentUser(request);
    const body = validateBody(changePasswordSchema, request.body);
    ctx.rateLimiter.enforce(`password:${user.id}`, 3, WINDOWS.password);
    const valid = await ctx.users.verifyPassword(user, body.currentPassword);
    if (!valid) throw new AppError('VALIDATION', 'The current password is incorrect');
    await ctx.users.setPassword(user.id, body.newPassword);
    await ctx.sessions.revokeAllForUser(user.id, request.authSession?.tokenHash);
    response.status(204).end();
  });

  return router;
}
