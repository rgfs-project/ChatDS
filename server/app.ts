import { existsSync } from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { Express } from 'express';
import { createCsrfMiddleware, cookieParser } from './http/auth.js';
import type { AppContext } from './http/context.js';
import { errorHandler, notFoundHandler } from './http/errors.js';
import { apiCacheControl, permissionsPolicy, securityHeaders } from './http/security.js';
import { adminRouter } from './http/routes/admin.js';
import { attachmentRouter } from './http/routes/attachments.js';
import { authRouter } from './http/routes/auth.js';
import { conversationRouter } from './http/routes/conversations.js';
import { generationRouter } from './http/routes/generations.js';
import { healthRouter } from './http/routes/health.js';
import { providerRouter } from './http/routes/providers.js';

export function createApp(ctx: AppContext): Express {
  const app = express();
  app.disable('x-powered-by');
  if (ctx.config.trustProxy) app.set('trust proxy', 1);

  app.use(securityHeaders({ isProduction: ctx.config.isProduction }));
  app.use(permissionsPolicy());
  app.use(cookieParser());
  app.use(express.json({ limit: ctx.config.jsonBodyLimitBytes, strict: true }));
  app.use(apiCacheControl());

  app.use((request, response, next) => {
    const started = process.hrtime.bigint();
    response.on('finish', () => {
      const ms = Number(process.hrtime.bigint() - started) / 1_000_000;
      ctx.logger.debug('request', {
        method: request.method,
        path: request.path,
        status: response.statusCode,
        ms: Math.round(ms * 10) / 10,
      });
    });
    next();
  });

  const csrf = createCsrfMiddleware(
    { users: ctx.users, sessions: ctx.sessions },
    new Set(['/auth/login', '/auth/register']),
  );
  app.use('/api', csrf);

  app.use('/api', healthRouter(ctx));
  app.use('/api/auth', authRouter(ctx));
  app.use('/api/conversations', ctx.requireAuth, conversationRouter(ctx));
  app.use('/api/generations', ctx.requireAuth, generationRouter(ctx));
  app.use('/api/attachments', ctx.requireAuth, attachmentRouter(ctx));
  app.use('/api/admin', ctx.requireAuth, ctx.requireAdmin, adminRouter(ctx));
  app.use('/api', providerRouter(ctx));

  const clientDir = path.resolve(ctx.config.dataDir, '..', 'dist', 'client');
  const staticDir = existsSync(clientDir) ? clientDir : path.resolve('dist', 'client');
  if (existsSync(staticDir)) {
    app.use(
      express.static(staticDir, {
        index: false,
        maxAge: '1h',
        setHeaders: (response) => {
          response.setHeader('X-Content-Type-Options', 'nosniff');
        },
      }),
    );
    app.use((request, response, next) => {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        next();
        return;
      }
      if (request.path.startsWith('/api/')) {
        next();
        return;
      }
      response.sendFile(path.join(staticDir, 'index.html'));
    });
  }

  app.use(notFoundHandler());
  app.use(errorHandler(ctx.logger));
  return app;
}
