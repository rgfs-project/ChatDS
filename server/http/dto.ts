import type {
  AdminProviderDto,
  AdminUserDto,
  AttachmentRefDto,
  ConversationDto,
  ConversationSummaryDto,
  MessageDto,
  ProviderDto,
  PublicUserDto,
  SessionDto,
} from '../../shared/api.js';
import type { ConversationStore } from '../storage/conversations.js';
import type { AttachmentStore } from '../storage/attachments.js';
import { documentToMessages } from '../storage/markdown.js';
import type { ProviderRecord, ProviderRegistry } from '../providers/registry.js';
import type { UserRecord } from '../storage/users.js';
import type { ChatIndex } from '../storage/chatIndex.js';

export function publicUserDto(user: UserRecord): PublicUserDto {
  return { id: user.id, username: user.username, role: user.role };
}

export function sessionDto(
  user: UserRecord | null,
  csrfToken: string | null,
  registrationMode: 'open' | 'closed',
): SessionDto {
  return {
    authenticated: user !== null,
    user: user ? publicUserDto(user) : null,
    csrfToken,
    registrationMode,
  };
}

export interface ConversationDtoDeps {
  conversations: ConversationStore;
  attachments: AttachmentStore;
  index: ChatIndex;
}

export async function buildConversationDto(
  deps: ConversationDtoDeps,
  userId: string,
  summary: ConversationSummaryDto,
  activeGenerationId: string | null,
): Promise<ConversationDto> {
  const tolerant = await deps.conversations.readTolerant(userId, summary.id);
  const messages: MessageDto[] = [];
  if (tolerant.document) {
    for (const message of documentToMessages(tolerant.document)) {
      const refs: AttachmentRefDto[] = await deps.attachments.resolveRefs(
        userId,
        message.attachments,
      );
      messages.push({
        id: message.id,
        role: message.role,
        content: message.content,
        reasoning: message.reasoning,
        status: message.status,
        provider: message.provider,
        model: message.model,
        attachments: refs,
        tools: message.tools,
      });
    }
  }
  return { ...summary, messages, activeGenerationId };
}

export function providerDto(registry: ProviderRegistry): ProviderDto[] {
  return registry.publicList();
}

export function adminProviderDto(
  record: ProviderRecord,
  registry: ProviderRegistry,
): AdminProviderDto {
  return {
    id: record.id,
    name: record.name,
    kind: record.kind,
    baseUrl: record.baseUrl,
    hasApiKey: record.apiKey !== null && record.apiKey.length > 0,
    timeoutMs: record.timeoutMs,
    contextTokens: record.contextTokens,
    capabilities: { ...record.capabilities },
    status: registry.statusFor(record.id),
  };
}

export async function adminUserDto(user: UserRecord, index: ChatIndex): Promise<AdminUserDto> {
  const conversations = await index.list(user.id);
  return {
    id: user.id,
    username: user.username,
    role: user.role,
    status: user.status,
    createdAt: user.createdAt,
    conversationCount: conversations.length,
  };
}
