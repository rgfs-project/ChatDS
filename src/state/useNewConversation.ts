import { useCallback, useState } from 'react';
import { navigateToChat } from '../lib/hashRoute';
import { moveDraft, NEW_CONVERSATION_KEY } from '../lib/drafts';
import { errorMessage } from '../lib/errors';
import { useChat } from './chat';
import { useConversations } from './conversations';
import { useToast } from './toast';

/** Creates a server-side conversation and opens it. Used by the sidebar and welcome view. */
export function useNewConversation(): { creating: boolean; startNew: () => Promise<void> } {
  const conversations = useConversations();
  const chat = useChat();
  const toast = useToast();
  const [creating, setCreating] = useState(false);

  const startNew = useCallback(async () => {
    if (creating) return;
    setCreating(true);
    try {
      const conversation = await conversations.create();
      // A draft typed before the conversation existed belongs to it now.
      moveDraft(NEW_CONVERSATION_KEY, conversation.id);
      chat.adoptConversation(conversation);
      navigateToChat();
    } catch (error) {
      toast.notify({
        variant: 'error',
        title: 'Could not start a conversation',
        message: errorMessage(error),
      });
    } finally {
      setCreating(false);
    }
  }, [creating, conversations, chat, toast]);

  return { creating, startNew };
}
