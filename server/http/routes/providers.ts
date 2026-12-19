import { Router } from 'express';
import { currentUser } from '../auth.js';
import type { AppContext } from '../context.js';

export function providerRouter(ctx: AppContext): Router {
  const router = Router();

  router.get('/providers', ctx.requireAuth, (_request, response) => {
    response.json({ providers: ctx.providers.publicList() });
  });

  router.get('/models', ctx.requireAuth, async (request, response) => {
    const user = currentUser(request);
    response.json(await ctx.providers.allModels({ includeHidden: user.role === 'admin' }));
  });

  return router;
}
