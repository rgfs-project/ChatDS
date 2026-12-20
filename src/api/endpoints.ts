import type {
  AdminAuditListDto,
  AdminProviderDto,
  AdminProviderListDto,
  AdminSettingsDto,
  AdminUserDto,
  AdminUserListDto,
  AttachmentDto,
  ConversationDto,
  ConversationListDto,
  GenerationSnapshotDto,
  HealthDto,
  ModelsResponseDto,
  ProviderCapabilitiesDto,
  ProviderListDto,
  Role,
  SessionDto,
  StartGenerationDto,
  KiwixStatusDto,
  TestConnectionDto,
  UserStatus,
} from '@shared/api';
import { apiGet, apiSend, uploadAttachment } from './client';
import type { SendOptions, UploadOptions } from './client';

export interface StartGenerationRequest {
  conversationId: string;
  providerId: string;
  modelId: string;
  content: string;
  attachmentIds?: string[];
}

export interface RegenerateRequest {
  conversationId: string;
  providerId: string;
  modelId: string;
}

export interface EditLastRequest extends RegenerateRequest {
  content: string;
}

export interface AdminProviderWrite {
  name: string;
  baseUrl: string;
  apiKey?: string;
  timeoutMs: number;
  contextTokens?: number | null;
  capabilities: ProviderCapabilitiesDto;
  clearApiKey?: boolean;
}

export interface AdminSettingsUpdate {
  registrationMode?: 'open' | 'closed';
  defaultProviderId?: string | null;
  defaultModelId?: string | null;
  hiddenModels?: string[];
  attachments?: AdminSettingsDto['attachments'];
  kiwix?: {
    baseUrl?: string | null;
    books?: string[];
  };
}

export interface AdminUserUpdate {
  role?: Role;
  status?: UserStatus;
  password?: string;
}

export const api = {
  health: (): Promise<HealthDto> => apiGet<HealthDto>('/api/health'),

  session: (): Promise<SessionDto> => apiGet<SessionDto>('/api/auth/session'),

  login: (username: string, password: string): Promise<SessionDto> =>
    apiSend<SessionDto>('/api/auth/login', 'POST', { username, password }, { csrf: false }),

  register: (username: string, password: string): Promise<SessionDto> =>
    apiSend<SessionDto>('/api/auth/register', 'POST', { username, password }, { csrf: false }),

  logout: (): Promise<void> => apiSend<void>('/api/auth/logout', 'POST', {}),

  changePassword: (currentPassword: string, newPassword: string): Promise<void> =>
    apiSend<void>('/api/auth/password', 'POST', { currentPassword, newPassword }),

  listConversations: (options?: SendOptions): Promise<ConversationListDto> =>
    apiGet<ConversationListDto>('/api/conversations', { signal: options?.signal }),

  createConversation: (title?: string): Promise<ConversationDto> =>
    apiSend<ConversationDto>(
      '/api/conversations',
      'POST',
      title && title.trim() ? { title: title.trim() } : {},
    ),

  getConversation: (id: string, options?: SendOptions): Promise<ConversationDto> =>
    apiGet<ConversationDto>(`/api/conversations/${encodeURIComponent(id)}`, {
      signal: options?.signal,
      owner: 'conversation-detail',
    }),

  renameConversation: (id: string, title: string): Promise<ConversationDto> =>
    apiSend<ConversationDto>(`/api/conversations/${encodeURIComponent(id)}`, 'PATCH', {
      title,
    }),

  deleteConversation: (id: string): Promise<void> =>
    apiSend<void>(`/api/conversations/${encodeURIComponent(id)}`, 'DELETE'),

  startGeneration: (body: StartGenerationRequest): Promise<StartGenerationDto> =>
    apiSend<StartGenerationDto>('/api/generations', 'POST', body),

  regenerateGeneration: (body: RegenerateRequest): Promise<StartGenerationDto> =>
    apiSend<StartGenerationDto>('/api/generations/regenerate', 'POST', body),

  editLastGeneration: (body: EditLastRequest): Promise<StartGenerationDto> =>
    apiSend<StartGenerationDto>('/api/generations/edit-last', 'POST', body),

  getGeneration: (id: string, options?: SendOptions): Promise<GenerationSnapshotDto> =>
    apiGet<GenerationSnapshotDto>(`/api/generations/${encodeURIComponent(id)}`, {
      signal: options?.signal,
      owner: 'generation-detail',
    }),

  cancelGeneration: (id: string): Promise<GenerationSnapshotDto> =>
    apiSend<GenerationSnapshotDto>(`/api/generations/${encodeURIComponent(id)}/cancel`, 'POST'),

  listModels: (options?: SendOptions): Promise<ModelsResponseDto> =>
    apiGet<ModelsResponseDto>('/api/models', { signal: options?.signal }),

  listProviders: (): Promise<ProviderListDto> => apiGet<ProviderListDto>('/api/providers'),

  uploadAttachment: (file: File, options?: UploadOptions): Promise<AttachmentDto> =>
    uploadAttachment(file, options),

  deleteAttachment: (id: string): Promise<void> =>
    apiSend<void>(`/api/attachments/${encodeURIComponent(id)}`, 'DELETE'),

  attachmentContentUrl: (id: string): string =>
    `/api/attachments/${encodeURIComponent(id)}/content`,

  generationStreamUrl: (id: string): string => `/api/generations/${encodeURIComponent(id)}/stream`,

  /* --------------------------------- admin --------------------------------- */

  listAdminUsers: (): Promise<AdminUserListDto> => apiGet<AdminUserListDto>('/api/admin/users'),

  createAdminUser: (username: string, password: string, role: Role): Promise<AdminUserDto> =>
    apiSend<AdminUserDto>('/api/admin/users', 'POST', { username, password, role }),

  updateAdminUser: (id: string, body: AdminUserUpdate): Promise<AdminUserDto> =>
    apiSend<AdminUserDto>(`/api/admin/users/${encodeURIComponent(id)}`, 'PATCH', body),

  deleteAdminUser: (id: string, confirmUsername: string): Promise<void> =>
    apiSend<void>(`/api/admin/users/${encodeURIComponent(id)}`, 'DELETE', { confirmUsername }),

  listAdminProviders: (): Promise<AdminProviderListDto> =>
    apiGet<AdminProviderListDto>('/api/admin/providers'),

  createAdminProvider: (body: AdminProviderWrite): Promise<AdminProviderDto> =>
    apiSend<AdminProviderDto>('/api/admin/providers', 'POST', body),

  updateAdminProvider: (id: string, body: Partial<AdminProviderWrite>): Promise<AdminProviderDto> =>
    apiSend<AdminProviderDto>(`/api/admin/providers/${encodeURIComponent(id)}`, 'PATCH', body),

  deleteAdminProvider: (id: string): Promise<void> =>
    apiSend<void>(`/api/admin/providers/${encodeURIComponent(id)}`, 'DELETE'),

  testAdminProvider: (id: string): Promise<TestConnectionDto> =>
    apiSend<TestConnectionDto>(`/api/admin/providers/${encodeURIComponent(id)}/test`, 'POST'),

  refreshAdminProvider: (id: string): Promise<{ ok: boolean }> =>
    apiSend<{ ok: boolean }>(`/api/admin/providers/${encodeURIComponent(id)}/refresh`, 'POST'),

  getAdminSettings: (): Promise<AdminSettingsDto> =>
    apiGet<AdminSettingsDto>('/api/admin/settings'),

  updateAdminSettings: (body: AdminSettingsUpdate): Promise<AdminSettingsDto> =>
    apiSend<AdminSettingsDto>('/api/admin/settings', 'PATCH', body),

  testKiwix: (body: { baseUrl?: string; books?: string[] }): Promise<KiwixStatusDto> =>
    apiSend<KiwixStatusDto>('/api/admin/kiwix/test', 'POST', body),

  listAdminAudit: (): Promise<AdminAuditListDto> => apiGet<AdminAuditListDto>('/api/admin/audit'),

  rebuildIndex: (userId?: string): Promise<{ rebuilt: number }> =>
    apiSend<{ rebuilt: number }>(
      '/api/admin/maintenance/index-rebuild',
      'POST',
      userId ? { userId } : {},
    ),
};
