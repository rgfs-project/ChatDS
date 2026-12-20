import { Router } from 'express';
import type { Request } from 'express';
import type { Role, UserStatus } from '../../../shared/api.js';
import { LIMITS } from '../../../shared/api.js';
import { AppError, isAppError } from '../../errors.js';
import { kiwixClientFor } from '../../tools/index.js';
import { currentUser } from '../auth.js';
import type { AppContext } from '../context.js';
import { adminProviderDto, adminUserDto } from '../dto.js';
import { WINDOWS } from '../rateLimit.js';
import {
  adminCreateUserSchema,
  adminDeleteUserSchema,
  adminProviderSchema,
  adminSettingsSchema,
  adminUpdateProviderSchema,
  adminUpdateUserSchema,
  auditQuerySchema,
  indexRebuildSchema,
  kiwixTestSchema,
  validateBody,
  validateQuery,
} from '../validate.js';
import type { UserRecord } from '../../storage/users.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function userIdParam(request: Request): string {
  const id = request.params['id'];
  if (typeof id !== 'string' || !UUID_RE.test(id))
    throw new AppError('NOT_FOUND', 'User not found');
  return id;
}

export function adminRouter(ctx: AppContext): Router {
  const router = Router();

  const audit = async (
    actor: UserRecord,
    action: string,
    target: string,
    outcome: 'ok' | 'denied' | 'error' = 'ok',
  ): Promise<void> => {
    await ctx.audit.record({ actor: actor.id, action, target, outcome });
  };

  const limit = (actor: UserRecord, action: string): void => {
    ctx.rateLimiter.enforce(`admin:${actor.id}:${action}`, 60, WINDOWS.adminMutation);
  };

  const isLastActiveAdmin = async (user: UserRecord): Promise<boolean> => {
    if (user.role !== 'admin' || user.status !== 'active') return false;
    return (await ctx.users.countActiveAdmins()) <= 1;
  };

  /* ------------------------------- users ------------------------------- */

  router.get('/users', async (_request, response) => {
    const users = await ctx.users.list();
    const dtos = [];
    for (const user of users) dtos.push(await adminUserDto(user, ctx.index));
    response.json({ users: dtos });
  });

  router.post('/users', async (request, response) => {
    const actor = currentUser(request);
    limit(actor, 'user.create');
    const body = validateBody(adminCreateUserSchema, request.body);
    const user = await ctx.users.create({
      username: body.username,
      password: body.password,
      role: body.role,
    });
    await audit(actor, 'user.create', user.id);
    response.status(201).json(await adminUserDto(user, ctx.index));
  });

  router.patch('/users/:id', async (request, response) => {
    const actor = currentUser(request);
    limit(actor, 'user.update');
    const target = await ctx.users.get(userIdParam(request));
    if (!target) throw new AppError('NOT_FOUND', 'User not found');
    const body = validateBody(adminUpdateUserSchema, request.body);

    const reducesPrivileges =
      (body.role !== undefined && target.role === 'admin' && body.role === 'user') ||
      (body.status !== undefined && target.status === 'active' && body.status === 'disabled');
    if (reducesPrivileges && (await isLastActiveAdmin(target))) {
      await audit(actor, 'user.update', target.id, 'denied');
      throw new AppError('LAST_ADMIN', 'There must always be at least one active admin');
    }

    const updated = await ctx.users.update(target.id, {
      role: body.role as Role | undefined,
      status: body.status as UserStatus | undefined,
    });
    if (body.password !== undefined) {
      await ctx.users.setPassword(target.id, body.password);
      await ctx.sessions.revokeAllForUser(target.id);
    }
    if (reducesPrivileges) {
      await ctx.sessions.revokeAllForUser(target.id);
      await ctx.generations.terminateForUser(target.id);
    }
    await audit(actor, 'user.update', target.id);
    response.json(await adminUserDto(updated, ctx.index));
  });

  router.delete('/users/:id', async (request, response) => {
    const actor = currentUser(request);
    limit(actor, 'user.delete');
    const body = validateBody(adminDeleteUserSchema, request.body);
    const target = await ctx.users.get(userIdParam(request));
    if (!target) throw new AppError('NOT_FOUND', 'User not found');
    if (body.confirmUsername.toLowerCase() !== target.username.toLowerCase()) {
      throw new AppError('VALIDATION', 'Type the username to confirm deletion');
    }
    if (await isLastActiveAdmin(target)) {
      await audit(actor, 'user.delete', target.id, 'denied');
      throw new AppError('LAST_ADMIN', 'There must always be at least one active admin');
    }
    await ctx.sessions.revokeAllForUser(target.id);
    await ctx.generations.terminateForUser(target.id);
    await ctx.users.delete(target.id);
    await ctx.index.removeUser(target.id);
    await audit(actor, 'user.delete', target.id);
    response.status(204).end();
  });

  /* ----------------------------- providers ----------------------------- */

  router.get('/providers', (_request, response) => {
    response.json({
      providers: ctx.providers.list().map((record) => adminProviderDto(record, ctx.providers)),
    });
  });

  router.post('/providers', async (request, response) => {
    const actor = currentUser(request);
    limit(actor, 'provider.create');
    const body = validateBody(adminProviderSchema, request.body);
    const record = await ctx.providers.create({
      name: body.name,
      baseUrl: body.baseUrl,
      apiKey: body.apiKey ?? null,
      timeoutMs: body.timeoutMs,
      contextTokens: body.contextTokens ?? null,
      capabilities: body.capabilities,
    });
    await audit(actor, 'provider.create', record.id);
    response.status(201).json(adminProviderDto(record, ctx.providers));
  });

  router.patch('/providers/:id', async (request, response) => {
    const actor = currentUser(request);
    limit(actor, 'provider.update');
    const body = validateBody(adminUpdateProviderSchema, request.body);
    const id = request.params['id'] as string;
    const record = await ctx.providers.update(id, {
      name: body.name,
      baseUrl: body.baseUrl,
      apiKey: body.apiKey,
      clearApiKey: body.clearApiKey,
      timeoutMs: body.timeoutMs,
      contextTokens: body.contextTokens,
      capabilities: body.capabilities,
    });
    await audit(actor, 'provider.update', record.id);
    response.json(adminProviderDto(record, ctx.providers));
  });

  router.delete('/providers/:id', async (request, response) => {
    const actor = currentUser(request);
    limit(actor, 'provider.delete');
    const id = request.params['id'] as string;
    await ctx.providers.remove(id);
    await audit(actor, 'provider.delete', id);
    response.status(204).end();
  });

  router.post('/providers/:id/test', async (request, response) => {
    const actor = currentUser(request);
    limit(actor, 'provider.test');
    const id = request.params['id'] as string;
    const result = await ctx.providers.testConnection(id);
    await audit(actor, 'provider.test', id, result.ok ? 'ok' : 'error');
    response.json(result);
  });

  router.post('/providers/:id/refresh', async (request, response) => {
    const actor = currentUser(request);
    limit(actor, 'provider.refresh');
    const id = request.params['id'] as string;
    await ctx.providers.refreshProvider(id);
    await audit(actor, 'provider.refresh', id);
    response.json({ ok: true });
  });

  /* ------------------------------ settings ----------------------------- */

  router.get('/settings', async (_request, response) => {
    response.json(await ctx.settings.toDto(ctx.config));
  });

  router.patch('/settings', async (request, response) => {
    const actor = currentUser(request);
    limit(actor, 'settings.update');
    const body = validateBody(adminSettingsSchema, request.body);
    const current = await ctx.settings.get();

    let defaultProviderId = body.defaultProviderId ?? current.defaultProviderId ?? null;
    let defaultModelId = body.defaultModelId ?? current.defaultModelId ?? null;
    if (body.defaultProviderId === null) {
      defaultProviderId = null;
      defaultModelId = null;
    } else if (body.defaultModelId === null) {
      defaultModelId = null;
    } else if (body.defaultProviderId !== undefined || body.defaultModelId !== undefined) {
      if (!defaultProviderId || !defaultModelId) {
        defaultProviderId = null;
        defaultModelId = null;
      } else {
        await ctx.providers.resolveModel(defaultProviderId, defaultModelId, {
          includeHidden: true,
        });
      }
    }

    if (body.hiddenModels) {
      for (const entry of body.hiddenModels) {
        const separator = entry.indexOf('/');
        if (separator <= 0 || separator === entry.length - 1) {
          throw new AppError('VALIDATION', 'Hidden models must use the provider/model form');
        }
        const providerId = entry.slice(0, separator);
        if (!ctx.providers.find(providerId)) {
          throw new AppError('VALIDATION', 'A hidden model references an unknown provider');
        }
      }
    }

    const settings = await ctx.settings.update({
      registrationMode: body.registrationMode,
      defaultProviderId,
      defaultModelId,
      hiddenModels: body.hiddenModels,
      attachments: body.attachments,
      kiwix: body.kiwix
        ? {
            ...(body.kiwix.baseUrl !== undefined
              ? { baseUrl: body.kiwix.baseUrl?.trim() ? body.kiwix.baseUrl.trim() : null }
              : {}),
            ...(body.kiwix.books !== undefined ? { books: body.kiwix.books } : {}),
          }
        : undefined,
    });
    await audit(actor, 'settings.update', 'settings');
    response.json({
      registrationMode: settings.registrationMode ?? ctx.config.registrationMode,
      defaultProviderId: settings.defaultProviderId ?? null,
      defaultModelId: settings.defaultModelId ?? null,
      hiddenModels: settings.hiddenModels ?? [],
      attachments: await ctx.settings.attachmentLimits(ctx.config),
      kiwix: await ctx.settings.kiwix(),
    });
  });

  /**
   * Probing an offline library is the same request the tool would make, so a
   * green test means a reply can actually reach the books - and the book list it
   * returns is what an admin copies into the field above.
   */
  router.post('/kiwix/test', async (request, response) => {
    const actor = currentUser(request);
    limit(actor, 'kiwix.test');
    const body = validateBody(kiwixTestSchema, request.body);
    const saved = await ctx.settings.kiwix();
    const baseUrl = body.baseUrl?.trim() || saved.baseUrl;
    if (!baseUrl) {
      throw new AppError('VALIDATION', 'Enter the address of the kiwix-serve instance first');
    }
    const client = kiwixClientFor(
      { config: ctx.config, logger: ctx.logger, settings: ctx.settings },
      baseUrl,
      body.books ?? saved.books,
    );
    try {
      const status = await client.status();
      await audit(actor, 'kiwix.test', baseUrl);
      response.json({ ok: true, books: status.books, language: status.language, error: null });
    } catch (error) {
      const code = isAppError(error) ? error.code : 'PROVIDER_UNAVAILABLE';
      await audit(actor, 'kiwix.test', baseUrl, 'error');
      ctx.logger.info('kiwix connection test failed', { code });
      response.json({ ok: false, books: [], language: null, error: code });
    }
  });

  /* ------------------------------- audit ------------------------------- */

  router.get('/audit', async (request, response) => {
    const query = validateQuery(auditQuerySchema, request.query);
    response.json({ entries: await ctx.audit.list(query.limit ?? 100) });
  });

  /* ---------------------------- maintenance ---------------------------- */

  router.post('/maintenance/index-rebuild', async (request, response) => {
    const actor = currentUser(request);
    limit(actor, 'index.rebuild');
    const body = validateBody(indexRebuildSchema, request.body);
    if (body.userId) {
      const user = await ctx.users.get(body.userId);
      if (!user) throw new AppError('NOT_FOUND', 'User not found');
      const entries = await ctx.index.rebuild(user.id);
      await audit(actor, 'index.rebuild', user.id);
      response.json({ rebuilt: entries.length });
      return;
    }
    const users = await ctx.users.list();
    let rebuilt = 0;
    for (const user of users) rebuilt += (await ctx.index.rebuild(user.id)).length;
    await audit(actor, 'index.rebuild', 'all');
    response.json({ rebuilt });
  });

  return router;
}

export { LIMITS };
