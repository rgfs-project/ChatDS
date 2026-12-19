import type { AttachmentDto } from '@shared/api';

export interface Draft {
  text: string;
  attachments: AttachmentDto[];
}

export const NEW_CONVERSATION_KEY = 'new';

/**
 * Drafts live in memory for the lifetime of the tab. This is what preserves the
 * composer across a mid-use 401 and the sign-in screen that follows.
 */
const drafts = new Map<string, Draft>();

export function draftKey(conversationId: string | null): string {
  return conversationId ?? NEW_CONVERSATION_KEY;
}

export function getDraft(key: string): Draft {
  const draft = drafts.get(key);
  if (!draft) return { text: '', attachments: [] };
  return { text: draft.text, attachments: [...draft.attachments] };
}

export function saveDraft(key: string, draft: Draft): void {
  if (!draft.text && draft.attachments.length === 0) {
    drafts.delete(key);
    return;
  }
  drafts.set(key, { text: draft.text, attachments: [...draft.attachments] });
}

export function clearDraft(key: string): void {
  drafts.delete(key);
}

export function moveDraft(from: string, to: string): void {
  if (from === to) return;
  const draft = drafts.get(from);
  if (draft) {
    drafts.set(to, { text: draft.text, attachments: [...draft.attachments] });
    drafts.delete(from);
  }
}
