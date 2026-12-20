// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import type { SessionDto } from '@shared/api';
import { AuthProvider, useAuth } from '../../src/state/auth';

type Reply = 'network' | 'signed-in' | 'signed-out' | 'unauthorized';

function sessionBody(authenticated: boolean): SessionDto {
  return {
    authenticated,
    user: authenticated ? { id: 'u1', username: 'admin', role: 'admin' } : null,
    csrfToken: authenticated ? 'csrf-token' : null,
    registrationMode: 'closed',
  };
}

function stubFetch(replies: Reply[]) {
  let index = 0;
  const fetchMock = vi.fn(() => {
    const reply = replies[Math.min(index, replies.length - 1)];
    index += 1;
    if (reply === 'network') return Promise.reject(new TypeError('Failed to fetch'));
    if (reply === 'unauthorized') {
      return Promise.resolve({
        ok: false,
        status: 401,
        text: async () =>
          JSON.stringify({ error: { code: 'UNAUTHENTICATED', message: 'Not signed in' } }),
      } as unknown as Response);
    }
    return Promise.resolve({
      ok: true,
      status: 200,
      text: async () => JSON.stringify(sessionBody(reply === 'signed-in')),
    } as unknown as Response);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

/** Every auth state the tree painted, in order, plus the live value. */
function mount() {
  const seen: string[] = [];
  let latest: ReturnType<typeof useAuth> | undefined;

  function Probe() {
    latest = useAuth();
    seen.push(latest.status);
    return null;
  }

  render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  );

  return { seen, auth: () => latest! };
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('session bootstrap (a restart is not a sign-out)', () => {
  it('keeps the boot screen while the server is not answering', async () => {
    stubFetch(['network']);
    const { seen, auth } = mount();

    await advance(5_000);

    expect(auth().status).toBe('unknown');
    expect(auth().sessionUnreachable).toBe(true);
    expect(seen).not.toContain('unauthenticated');
  });

  it('picks the session up when the server comes back mid-retry', async () => {
    // Four failures: attempts at 0, 250, 750 and 1500 ms, answered at 2.5 s.
    stubFetch(['network', 'network', 'network', 'network', 'signed-in']);
    const { seen, auth } = mount();

    await advance(5_000);

    expect(auth().status).toBe('authenticated');
    expect(auth().user?.username).toBe('admin');
    // The sign-in form never appeared on the way through the outage.
    expect(seen).not.toContain('unauthenticated');
  });

  it('shows the sign-in form when the server answers that nobody is signed in', async () => {
    stubFetch(['signed-out']);
    const { auth } = mount();

    await advance(50);

    expect(auth().status).toBe('unauthenticated');
    expect(auth().sessionUnreachable).toBe(false);
  });

  it('treats a 401 as an answer, not an outage', async () => {
    stubFetch(['unauthorized']);
    const { auth } = mount();

    await advance(2_000);

    expect(auth().status).toBe('unauthenticated');
    expect(auth().sessionUnreachable).toBe(false);
  });

  it('stops retrying on its own, and Retry starts a fresh round', async () => {
    const fetchMock = stubFetch(['network']);
    const { auth } = mount();

    await advance(60_000);
    const attempts = fetchMock.mock.calls.length;
    expect(auth().status).toBe('unknown');
    expect(auth().sessionUnreachable).toBe(true);

    // The loop is finished: the reader presses the button instead.
    await advance(60_000);
    expect(fetchMock.mock.calls.length).toBe(attempts);

    stubFetch(['signed-in']);
    act(() => {
      auth().retrySession();
    });
    await advance(50);

    expect(auth().status).toBe('authenticated');
    expect(auth().sessionUnreachable).toBe(false);
  });
});
