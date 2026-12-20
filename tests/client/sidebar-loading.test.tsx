// @vitest-environment jsdom
import { useEffect, useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { AuthProvider } from '../../src/state/auth';
import { ChatProvider } from '../../src/state/chat';
import { ConversationsProvider, useConversations } from '../../src/state/conversations';
import { ModelsProvider } from '../../src/state/models';
import { ToastProvider } from '../../src/state/toast';
import { ConversationList } from '../../src/components/Sidebar';

interface Deferred {
  url: string;
  resolve: (body: unknown) => void;
}

const SESSION = {
  authenticated: true,
  user: { id: 'u1', username: 'admin', role: 'admin' },
  csrfToken: 'csrf-token',
  registrationMode: 'closed',
};

const CONVERSATION = {
  id: 'c1',
  title: 'Hello',
  createdAt: '2026-12-20T00:00:00.000Z',
  updatedAt: '2026-12-20T00:00:00.000Z',
  messageCount: 2,
  malformed: false,
};

function stubFetch() {
  const pending: Deferred[] = [];
  const fetchMock = vi.fn((input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/api/auth/session')) {
      return Promise.resolve({
        ok: true,
        status: 200,
        text: async () => JSON.stringify(SESSION),
      } as unknown as Response);
    }
    return new Promise<Response>((resolve) => {
      pending.push({
        url,
        resolve: (body) =>
          resolve({
            ok: true,
            status: 200,
            text: async () => JSON.stringify(body),
          } as unknown as Response),
      });
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  return pending;
}

function ListHarness() {
  const conversations = useConversations();
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void conversations.load();
  }, [conversations]);

  return <ConversationList />;
}

function Providers({ children }: { children: React.ReactNode }) {
  return (
    <ToastProvider>
      <AuthProvider>
        <ModelsProvider>
          <ConversationsProvider>
            <ChatProvider>{children}</ChatProvider>
          </ConversationsProvider>
        </ModelsProvider>
      </AuthProvider>
    </ToastProvider>
  );
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the sidebar conversation list', () => {
  it('paints no grey rows for a list that arrives in a blink', async () => {
    const pending = stubFetch();
    const { container } = render(
      <Providers>
        <ListHarness />
      </Providers>,
    );

    // Session resolves, the list request starts and stays in flight.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(container.querySelectorAll('.skeleton--conversation')).toHaveLength(0);
    expect(container.querySelector('.conversation-list--empty')).not.toBeNull();

    // Past the delay the rows are the honest thing to show.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(container.querySelectorAll('.skeleton--conversation')).toHaveLength(5);

    const list = pending.find((entry) => entry.url.includes('/api/conversations'));
    list?.resolve({ conversations: [CONVERSATION] });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(screen.getByText('Hello')).toBeInTheDocument();
    expect(container.querySelectorAll('.skeleton--conversation')).toHaveLength(0);
  });
});
