import { useCallback } from 'react';
import { navigateToChat } from '../lib/hashRoute';
import { useChat } from './chat';

/**
 * Opens an empty chat. The conversation is created server-side on the first
 * send, so pressing New chat repeatedly never leaves empty records behind.
 */
export function useNewConversation(): { startNew: () => void } {
  const chat = useChat();

  const startNew = useCallback(() => {
    chat.clearConversation();
    navigateToChat();
  }, [chat]);

  return { startNew };
}
