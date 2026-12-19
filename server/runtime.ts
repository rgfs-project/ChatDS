import fs from 'node:fs/promises';
import type { Express } from 'express';
import type { Config } from './config.js';
import { ConfigError, loadConfig } from './config.js';
import { createLogger, type Logger } from './logger.js';
import { createApp } from './app.js';
import { createRequireAuth, requireAdmin } from './http/auth.js';
import type { AppContext } from './http/context.js';
import { RateLimiter } from './http/rateLimit.js';
import { GenerationManager } from './generations/manager.js';
import { ProviderRegistry } from './providers/registry.js';
import { AttachmentStore } from './storage/attachments.js';
import { ChatIndex } from './storage/chatIndex.js';
import { ConversationStore } from './storage/conversations.js';
import { cleanupTempFiles } from './storage/fsAtomic.js';
import { Paths } from './storage/paths.js';
import { SessionStore } from './storage/sessions.js';
import { AuditStore, SettingsStore } from './storage/settings.js';
import { UserStore } from './storage/users.js';

export interface Runtime {
  app: Express;
  ctx: AppContext;
  close: () => Promise<void>;
}

/**
 * Builds the whole application (storage, providers, generations, HTTP) without
 * binding a socket. Used by the server entry point and by integration tests so
 * both exercise exactly the same wiring.
 */
export async function createRuntime(
  config: Config,
  logger: Logger = createLogger({ level: config.logLevel }),
): Promise<Runtime> {
  await fs.mkdir(config.dataDir, { recursive: true, mode: 0o700 });
  await cleanupTempFiles(config.dataDir, new Date(0));

  const paths = new Paths(config.dataDir);
  const users = new UserStore(paths, logger, config);
  await users.init();
  const sessions = new SessionStore(paths, logger, config);
  const index = new ChatIndex(paths, logger);
  const conversations = new ConversationStore(paths, index, logger);
  const settings = new SettingsStore(paths, logger);
  await settings.init();
  const audit = new AuditStore(paths, logger);
  const attachments = new AttachmentStore(paths, logger, config);
  const providers = new ProviderRegistry(paths, logger, config, settings);
  await providers.init();

  const generations = new GenerationManager({
    config,
    paths,
    logger,
    conversations,
    attachments,
    providers,
    settings,
    chatIndex: index,
  });

  const allUsers = await users.list();
  for (const user of allUsers) {
    // Startup rebuild: hand-edited Markdown must be reflected after a restart,
    // and a stale or partially written index must never mask a conversation.
    await index.rebuild(user.id);
    await attachments.init([user.id]);
    const documents: Array<{
      id: string;
      blocks: Array<{ type: string; id: string; attachments?: string[] }>;
    }> = [];
    for (const conversationId of await conversations.listIds(user.id)) {
      try {
        const loaded = await conversations.read(user.id, conversationId);
        documents.push({
          id: conversationId,
          blocks: loaded.document.blocks.map((block) => ({
            type: block.type,
            id: block.id,
            ...(block.attachments ? { attachments: block.attachments } : {}),
          })),
        });
      } catch {
        // Malformed conversations stay untouched; they are simply not reconciled.
      }
    }
    await attachments.reconcile(user.id, documents);
  }
  await generations.recoverOnStartup();
  await sessions.cleanup();

  const rateLimiter = new RateLimiter(config.rateLimitEnabled);
  const requireAuth = createRequireAuth({ users, sessions });

  const ctx: AppContext = {
    config,
    logger,
    paths,
    users,
    sessions,
    conversations,
    index,
    attachments,
    providers,
    settings,
    audit,
    generations,
    rateLimiter,
    requireAuth,
    requireAdmin,
  };

  const app = createApp(ctx);

  const close = async (): Promise<void> => {
    generations.shutdown();
  };

  return { app, ctx, close };
}

export function loadRuntimeConfig(env: NodeJS.ProcessEnv = process.env): Config {
  try {
    return loadConfig(env);
  } catch (error) {
    if (error instanceof ConfigError) {
      process.stderr.write(`${error.message}\n`);
      process.exit(1);
    }
    throw error;
  }
}
