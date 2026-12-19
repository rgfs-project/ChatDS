import type { ErrorCode } from '@shared/api';
import { ApiError } from '../api/client';

const FRIENDLY: Partial<Record<ErrorCode, string>> = {
  VALIDATION: 'Some of the details need attention.',
  NOT_FOUND: 'That item no longer exists.',
  PAYLOAD_TOO_LARGE: 'That request was too large.',
  INTERNAL: 'The server hit an unexpected problem. Try again.',
  PROVIDER_UNAVAILABLE: 'The selected provider is unavailable.',
  PROVIDER_ERROR: 'The provider returned an error.',
  PROVIDER_TIMEOUT: 'The provider took too long to respond.',
  MODEL_NOT_FOUND: 'That model is no longer available.',
  GENERATION_NOT_FOUND: 'That response is no longer available.',
  CONVERSATION_MALFORMED:
    'This conversation is damaged. ChatDS never rewrites damaged conversations, so it can only be deleted.',
  GENERATION_IN_PROGRESS: 'A response is already in progress in this conversation.',
  CONTEXT_TOO_LARGE:
    'This conversation is too long for the selected model. Try a model with a larger context window.',
  UNAUTHENTICATED: 'Your session has ended. Sign in to continue.',
  FORBIDDEN: 'You do not have permission to do that.',
  CSRF_INVALID: 'Your session could not be verified. Reload the page and try again.',
  CONFLICT: 'That action conflicts with the current state. Refresh and try again.',
  REGISTRATION_CLOSED: 'Registration is closed on this server.',
  PROVIDER_NOT_FOUND: 'That provider no longer exists.',
  ENDPOINT_NOT_ALLOWED: 'That provider endpoint is not allowed.',
  LAST_ADMIN: 'There must always be at least one active administrator.',
  UNSUPPORTED_MEDIA_TYPE: 'That file type is not supported.',
  QUOTA_EXCEEDED: 'You have reached the attachment storage limit.',
  MODEL_CAPABILITY_UNSUPPORTED: 'This model cannot handle one of the attachments you selected.',
  RATE_LIMITED: 'Too many requests. Wait a moment and try again.',
};

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'ABORTED') return '';
    if (error.code === 'STALE') return '';
    if (error.code === 'NETWORK')
      return 'Could not reach the server. Check your connection and try again.';
    const friendly = FRIENDLY[error.code as ErrorCode];
    return friendly ?? error.message ?? 'Something went wrong.';
  }
  if (error instanceof Error && error.message) return error.message;
  return 'Something went wrong.';
}

export function isUnauthenticated(error: unknown): boolean {
  return error instanceof ApiError && (error.code === 'UNAUTHENTICATED' || error.status === 401);
}

export function errorCode(error: unknown): string | null {
  return error instanceof ApiError ? error.code : null;
}
