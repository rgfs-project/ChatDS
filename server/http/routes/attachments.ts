import { createReadStream } from 'node:fs';
import { Router } from 'express';
import type { Request } from 'express';
import { AppError } from '../../errors.js';
import { currentUser } from '../auth.js';
import type { AppContext } from '../context.js';
import { WINDOWS } from '../rateLimit.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function attachmentId(request: Request): string {
  const id = request.params['id'];
  if (typeof id !== 'string' || !UUID_RE.test(id))
    throw new AppError('NOT_FOUND', 'Attachment not found');
  return id;
}

function contentDisposition(filename: string, inline: boolean): string {
  const fallback = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const encoded = encodeURIComponent(filename).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${inline ? 'inline' : 'attachment'}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

export function attachmentRouter(ctx: AppContext): Router {
  const router = Router();

  router.post('/', async (request, response) => {
    const user = currentUser(request);
    ctx.rateLimiter.enforce(`upload:${user.id}`, 30, WINDOWS.upload);
    const limits = await ctx.settings.attachmentLimits(ctx.config);
    const meta = await ctx.attachments.upload(user.id, request, limits);
    response.status(201).json(await ctx.attachments.toDto(user.id, meta));
  });

  router.get('/:id', async (request, response) => {
    const user = currentUser(request);
    const meta = await ctx.attachments.get(user.id, attachmentId(request));
    response.json(await ctx.attachments.toDto(user.id, meta));
  });

  router.get('/:id/content', async (request, response) => {
    const user = currentUser(request);
    const meta = await ctx.attachments.get(user.id, attachmentId(request));
    const blob = await ctx.attachments.blobPath(user.id, meta.id);
    const inline = meta.kind === 'image';
    response.setHeader('Content-Type', meta.mediaType);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
    response.setHeader('Cache-Control', 'private, max-age=300');
    response.setHeader('Content-Length', String(meta.size));
    response.setHeader('Content-Disposition', contentDisposition(meta.filename, inline));
    const stream = createReadStream(blob);
    stream.on('error', () => {
      if (!response.headersSent) {
        response.status(404).json({
          error: { code: 'NOT_FOUND', message: 'Attachment content is missing' },
        });
      } else {
        response.destroy();
      }
    });
    stream.pipe(response);
  });

  router.delete('/:id', async (request, response) => {
    const user = currentUser(request);
    await ctx.attachments.delete(user.id, attachmentId(request));
    response.status(204).end();
  });

  return router;
}
