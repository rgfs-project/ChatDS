// @vitest-environment jsdom
import { useEffect, useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { AuthProvider } from '../../src/state/auth';
import { ChatProvider } from '../../src/state/chat';
import { ConversationsProvider } from '../../src/state/conversations';
import { ModelsProvider, useModels } from '../../src/state/models';
import { ToastProvider } from '../../src/state/toast';
import { Composer } from '../../src/components/Composer';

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

const MODELS = {
  providers: [
    {
      id: 'p1',
      name: 'Local provider',
      status: 'ok',
      stale: false,
      error: null,
      capabilities: { vision: true, reasoning: true },
      models: [
        {
          id: 'm1',
          providerId: 'p1',
          name: 'Model One',
          contextTokens: 8192,
          capabilities: { vision: true, reasoning: false },
        },
      ],
    },
  ],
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

function ComposerHarness() {
  const models = useModels();
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void models.load();
  }, [models]);

  return <Composer variant="welcome" />;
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

describe('the model list on first paint', () => {
  it('names the load only once it is worth naming', async () => {
    const pending = stubFetch();
    const { container } = render(
      <Providers>
        <ComposerHarness />
      </Providers>,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    // Nothing claims to be loading while the answer may still be instant.
    expect(screen.queryByText('Loading models…')).toBeNull();
    expect(container.querySelector('.model-trigger')?.textContent).toBe('');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });

    expect(container.querySelector('.composer__note')?.textContent).toBe('Loading models…');
    expect(container.querySelector('.model-trigger')?.textContent).toBe('Loading models…');

    const list = pending.find((entry) => entry.url.includes('/api/models'));
    list?.resolve(MODELS);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(container.querySelector('.composer__note')).toBeNull();
    expect(container.querySelector('.model-trigger')?.textContent).toContain('Model One');
  });
});
