/**
 * Shared API contract between the browser client and the server.
 *
 * These types describe wire DTOs only. They never contain storage records,
 * password hashes, filesystem paths, provider secrets, or provider payloads.
 */

export const ERROR_CODES = [
  'VALIDATION',
  'NOT_FOUND',
  'PAYLOAD_TOO_LARGE',
  'INTERNAL',
  'PROVIDER_UNAVAILABLE',
  'PROVIDER_ERROR',
  'PROVIDER_TIMEOUT',
  'MODEL_NOT_FOUND',
  'GENERATION_NOT_FOUND',
  'CONVERSATION_MALFORMED',
  'GENERATION_IN_PROGRESS',
  'CONTEXT_TOO_LARGE',
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'CSRF_INVALID',
  'CONFLICT',
  'REGISTRATION_CLOSED',
  'PROVIDER_NOT_FOUND',
  'ENDPOINT_NOT_ALLOWED',
  'LAST_ADMIN',
  'UNSUPPORTED_MEDIA_TYPE',
  'QUOTA_EXCEEDED',
  'MODEL_CAPABILITY_UNSUPPORTED',
  'RATE_LIMITED',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export interface ApiErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    details?: Record<string, unknown>;
  };
}

export interface HealthDto {
  status: 'ok';
  version: string;
}

export type Role = 'user' | 'admin';
export type UserStatus = 'active' | 'disabled';

export interface PublicUserDto {
  id: string;
  username: string;
  role: Role;
}

export interface SessionDto {
  authenticated: boolean;
  user: PublicUserDto | null;
  csrfToken: string | null;
  registrationMode: 'open' | 'closed';
}

export type MessageStatus = 'complete' | 'cancelled' | 'failed' | 'timed_out' | 'interrupted';

export type MessageRole = 'system' | 'user' | 'assistant';

export interface ToolActivityDto {
  name: string;
  label: string;
  status: 'ok' | 'error';
}

export interface AttachmentRefDto {
  id: string;
  filename: string;
  mediaType: string;
  kind: 'image' | 'text';
  size: number;
  missing: boolean;
}

export interface MessageDto {
  id: string;
  role: MessageRole;
  content: string;
  reasoning: string | null;
  status: MessageStatus | null;
  provider: string | null;
  model: string | null;
  attachments: AttachmentRefDto[];
  tools: ToolActivityDto[];
}

export interface ConversationSummaryDto {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  malformed: boolean;
}

export interface ConversationDto extends ConversationSummaryDto {
  messages: MessageDto[];
  activeGenerationId: string | null;
}

export interface ConversationListDto {
  conversations: ConversationSummaryDto[];
}

export type GenerationState =
  'pending' | 'streaming' | 'completed' | 'cancelled' | 'failed' | 'timed_out' | 'interrupted';

export interface GenerationSnapshotDto {
  id: string;
  conversationId: string;
  userMessageId: string;
  assistantMessageId: string;
  state: GenerationState;
  content: string;
  reasoning: string;
  tools: ToolActivityDto[];
  status: MessageStatus | null;
  error: { code: ErrorCode; message: string } | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface StartGenerationDto {
  generationId: string;
  userMessageId: string;
  assistantMessageId: string;
}

export type GenerationStreamEvent =
  | { type: 'snapshot'; generation: GenerationSnapshotDto }
  | { type: 'state'; generationId: string; state: GenerationState; at: string }
  | { type: 'reasoning'; generationId: string; delta: string }
  | { type: 'content'; generationId: string; delta: string }
  | {
      type: 'tool';
      generationId: string;
      tool: string;
      label: string;
      status: 'ok' | 'error';
    }
  | { type: 'terminal'; generation: GenerationSnapshotDto }
  | { type: 'resync'; generation: GenerationSnapshotDto };

export interface ProviderCapabilitiesDto {
  vision: boolean;
  reasoning: boolean;
}

export type ProviderStatus = 'ok' | 'stale' | 'unavailable';

export interface ProviderDto {
  id: string;
  name: string;
  status: ProviderStatus;
  capabilities: ProviderCapabilitiesDto;
}

export interface ModelDto {
  id: string;
  providerId: string;
  name: string;
  contextTokens: number | null;
  capabilities: ProviderCapabilitiesDto;
}

export interface ProviderModelsDto extends ProviderDto {
  stale: boolean;
  models: ModelDto[];
  error: ErrorCode | null;
}

export interface ModelsResponseDto {
  providers: ProviderModelsDto[];
}

export interface ProviderListDto {
  providers: ProviderDto[];
}

export interface AttachmentDto {
  id: string;
  filename: string;
  mediaType: string;
  kind: 'image' | 'text';
  size: number;
  linked: boolean;
  createdAt: string;
}

/* ----------------------------- admin DTOs ----------------------------- */

export interface AdminUserDto {
  id: string;
  username: string;
  role: Role;
  status: UserStatus;
  createdAt: string;
  conversationCount: number;
}

export interface AdminUserListDto {
  users: AdminUserDto[];
}

export interface AdminProviderDto {
  id: string;
  name: string;
  kind: 'openai-compatible';
  baseUrl: string;
  hasApiKey: boolean;
  timeoutMs: number;
  contextTokens: number | null;
  capabilities: ProviderCapabilitiesDto;
  status: ProviderStatus;
}

export interface AdminProviderListDto {
  providers: AdminProviderDto[];
}

export interface AdminSettingsDto {
  registrationMode: 'open' | 'closed';
  defaultProviderId: string | null;
  defaultModelId: string | null;
  hiddenModels: string[];
  attachments: {
    maxFileSize: number;
    maxPerMessage: number;
    maxTotalBytesPerUser: number;
    maxInlinedTextBytes: number;
  };
  kiwix: {
    baseUrl: string | null;
    books: string[];
  };
}

export interface AdminAuditEntryDto {
  at: string;
  actor: string;
  action: string;
  target: string;
  outcome: 'ok' | 'denied' | 'error';
}

export interface AdminAuditListDto {
  entries: AdminAuditEntryDto[];
}

export interface TestConnectionDto {
  ok: boolean;
  latencyMs: number;
  modelCount: number;
  error: ErrorCode | null;
}

export interface KiwixStatusDto {
  ok: boolean;
  books: string[];
  language: string | null;
  error: ErrorCode | null;
}

/* ------------------------------ constants ----------------------------- */

export const LIMITS = {
  usernameMin: 3,
  usernameMax: 32,
  passwordMin: 10,
  passwordMax: 200,
  titleMax: 200,
  messageMax: 200_000,
  attachmentFilenameMax: 255,
  maxAttachmentsPerMessage: 10,
  maxHiddenModels: 500,
  kiwixBooks: 8,
  toolRounds: 4,
  toolCallsPerRound: 6,
  toolResultMax: 4000,
} as const;
