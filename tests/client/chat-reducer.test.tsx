import { describe, expect, it } from 'vitest';
import { chatReducer, INITIAL_STATE } from '../../src/state/chat';

/** A conversation already on screen, with one turn in it. */
function openConversation() {
  return chatReducer(
    { ...INITIAL_STATE, conversationId: 'c1', loadStatus: 'success' as const },
    {
      type: 'loadSuccess',
      conversation: {
        id: 'c1',
        title: 'Test',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        messageCount: 1,
        activeGenerationId: null,
        malformed: false,
        messages: [
          {
            id: 'm1',
            role: 'user' as const,
            content: 'Hello',
            reasoning: null,
            status: null,
            provider: null,
            model: null,
            attachments: [],
            tools: [],
          },
        ],
      },
    },
  );
}

describe('opening a conversation', () => {
  it('leaves the transcript alone when it is already open', () => {
    // Reloading the open conversation used to empty the messages first, so a
    // retry, an auth epoch, or a re-open blanked the transcript for a whole
    // round trip — including while an answer was streaming.
    const state = openConversation();
    const again = chatReducer(state, { type: 'open', id: 'c1' });

    expect(again).toBe(state);
    expect(again.messages).toHaveLength(1);
  });

  it('still empties the transcript when the conversation changes', () => {
    const state = openConversation();
    const next = chatReducer(state, { type: 'open', id: 'c2' });

    expect(next.conversationId).toBe('c2');
    expect(next.messages).toEqual([]);
    expect(next.loadStatus).toBe('loading');
  });
});
