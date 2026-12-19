import { Router } from 'express';
import type { Request } from 'express';
import { AppError } from '../../errors.js';
import { currentUser } from '../auth.js';
import type { AppContext } from '../context.js';
import { buildConversationDto } from '../dto.js';
import { createConversationSchema, renameConversationSchema, validateBody } from '../validate.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function conversationId(request: Request): string {
  const id = request.params['id'];
  if (typeof id !== 'string' || !UUID_RE.test(id))
    throw new AppError('NOT_FOUND', 'Conversation not found');
  return id;
}

export function conversationRouter(ctx: AppContext): Router {
  const router = Router();
  const dtoFor = async (userId: string, conversationId: string) => {
    const summary = await ctx.conversations.getSummary(userId, conversationId);
    return buildConversationDto(
      { conversations: ctx.conversations, attachments: ctx.attachments, index: ctx.index },
      userId,
      summary,
      ctx.generations.activeForConversation(userId, conversationId),
    );
  };

  router.get('/', async (request, response) => {
    const user = currentUser(request);
    response.json({ conversations: await ctx.conversations.list(user.id) });
  });

  router.post('/', async (request, response) => {
    const user = currentUser(request);
    const body = validateBody(createConversationSchema, request.body);
    const summary = await ctx.conversations.create(user.id, body.title);
    response.status(201).json(await dtoFor(user.id, summary.id));
  });

  router.get('/:id', async (request, response) => {
    const user = currentUser(request);
    const id = conversationId(request);
    const summary = await ctx.conversations.getSummary(user.id, id);
    if (summary.malformed) {
      throw new AppError('CONVERSATION_MALFORMED', 'Conversation file is malformed');
    }
    response.json(await dtoFor(user.id, id));
  });

  router.patch('/:id', async (request, response) => {
    const user = currentUser(request);
    const id = conversationId(request);
    const body = validateBody(renameConversationSchema, request.body);
    await ctx.conversations.rename(user.id, id, body.title);
    response.json(await dtoFor(user.id, id));
  });

  router.delete('/:id', async (request, response) => {
    const user = currentUser(request);
    const id = conversationId(request);
    await ctx.conversations.getSummary(user.id, id);
    await ctx.conversations.delete(user.id, id);
    await ctx.attachments.deleteLinkedToConversation(user.id, id);
    response.status(204).end();
  });

  return router;
}
