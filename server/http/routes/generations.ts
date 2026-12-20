import { Router } from 'express';
import type { Request } from 'express';
import { AppError } from '../../errors.js';
import { currentUser } from '../auth.js';
import type { AppContext } from '../context.js';
import { WINDOWS } from '../rateLimit.js';
import {
  editLastSchema,
  regenerateSchema,
  startGenerationSchema,
  validateBody,
} from '../validate.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function generationId(request: Request): string {
  const id = request.params['id'];
  if (typeof id !== 'string' || !UUID_RE.test(id)) {
    throw new AppError('GENERATION_NOT_FOUND', 'Generation not found');
  }
  return id;
}

function lastEventId(request: Request): number | null {
  const header = request.get('last-event-id');
  const query = request.query['lastEventId'];
  const raw = header ?? (typeof query === 'string' ? query : undefined);
  if (raw === undefined || raw === null || raw === '') return null;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0) return null;
  return parsed;
}

export function generationRouter(ctx: AppContext): Router {
  const router = Router();

  router.post('/', async (request, response) => {
    const user = currentUser(request);
    const body = validateBody(startGenerationSchema, request.body);
    ctx.rateLimiter.enforce(`generation:user:${user.id}`, 30, WINDOWS.generation);
    const started = await ctx.generations.start({
      userId: user.id,
      conversationId: body.conversationId,
      providerId: body.providerId,
      modelId: body.modelId,
      content: body.content,
      attachmentIds: body.attachmentIds ?? [],
      includeHiddenModels: user.role === 'admin',
    });
    response.status(202).json(started);
  });

  router.post('/regenerate', async (request, response) => {
    const user = currentUser(request);
    const body = validateBody(regenerateSchema, request.body);
    ctx.rateLimiter.enforce(`generation:user:${user.id}`, 30, WINDOWS.generation);
    const started = await ctx.generations.regenerate({
      userId: user.id,
      conversationId: body.conversationId,
      providerId: body.providerId,
      modelId: body.modelId,
      includeHiddenModels: user.role === 'admin',
    });
    response.status(202).json(started);
  });

  router.post('/edit-last', async (request, response) => {
    const user = currentUser(request);
    const body = validateBody(editLastSchema, request.body);
    ctx.rateLimiter.enforce(`generation:user:${user.id}`, 30, WINDOWS.generation);
    const started = await ctx.generations.editLast({
      userId: user.id,
      conversationId: body.conversationId,
      providerId: body.providerId,
      modelId: body.modelId,
      content: body.content,
      includeHiddenModels: user.role === 'admin',
    });
    response.status(202).json(started);
  });

  router.get('/:id', async (request, response) => {
    const user = currentUser(request);
    response.json(await ctx.generations.snapshot(user.id, generationId(request)));
  });

  router.get('/:id/stream', async (request, response, next) => {
    try {
      const user = currentUser(request);
      await ctx.generations.subscribe(
        user.id,
        generationId(request),
        lastEventId(request),
        response,
      );
    } catch (error) {
      next(error);
    }
  });

  router.post('/:id/cancel', async (request, response) => {
    const user = currentUser(request);
    response.json(await ctx.generations.cancel(user.id, generationId(request)));
  });

  return router;
}
