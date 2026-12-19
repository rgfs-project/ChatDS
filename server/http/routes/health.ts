import { Router } from 'express';
import type { AppContext } from '../context.js';

export function healthRouter(ctx: AppContext): Router {
  const router = Router();
  router.get('/health', (_request, response) => {
    response.json({ status: 'ok', version: ctx.config.version });
  });
  return router;
}
