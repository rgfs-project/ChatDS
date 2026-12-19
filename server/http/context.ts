import type { RequestHandler } from 'express';
import type { Config } from '../config.js';
import type { Logger } from '../logger.js';
import type { AttachmentStore } from '../storage/attachments.js';
import type { ChatIndex } from '../storage/chatIndex.js';
import type { ConversationStore } from '../storage/conversations.js';
import type { Paths } from '../storage/paths.js';
import type { SessionStore } from '../storage/sessions.js';
import type { AuditStore, SettingsStore } from '../storage/settings.js';
import type { UserStore } from '../storage/users.js';
import type { ProviderRegistry } from '../providers/registry.js';
import type { GenerationManager } from '../generations/manager.js';
import type { RateLimiter } from './rateLimit.js';

export interface AppContext {
  config: Config;
  logger: Logger;
  paths: Paths;
  users: UserStore;
  sessions: SessionStore;
  conversations: ConversationStore;
  index: ChatIndex;
  attachments: AttachmentStore;
  providers: ProviderRegistry;
  settings: SettingsStore;
  audit: AuditStore;
  generations: GenerationManager;
  rateLimiter: RateLimiter;
  requireAuth: RequestHandler;
  requireAdmin: RequestHandler;
}
