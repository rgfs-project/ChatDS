// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { AuthProvider } from '../../src/state/auth';
import { BootScreen } from '../../src/components/BootScreen';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the boot screen', () => {
  it('holds the wordmark back so a fast boot paints nothing at all', async () => {
    // A session check that answers late: nothing is known yet at 250 ms.
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            window.setTimeout(
              () =>
                resolve({
                  ok: true,
                  status: 200,
                  text: async () =>
                    JSON.stringify({
                      authenticated: false,
                      user: null,
                      csrfToken: null,
                      registrationMode: 'closed',
                    }),
                } as unknown as Response),
              4_000,
            );
          }),
      ),
    );

    render(
      <AuthProvider>
        <BootScreen />
      </AuthProvider>,
    );

    expect(screen.queryByRole('heading', { name: 'ChatDS' })).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('Loading ChatDS…');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });

    expect(screen.getByRole('heading', { name: 'ChatDS' })).toBeInTheDocument();

    // Let the request settle so the shared GET never outlives this test.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_000);
    });
  });

  it('names the wait, then offers Retry, once the server stays silent', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
    );

    render(
      <AuthProvider>
        <BootScreen />
      </AuthProvider>,
    );

    // Let the first failed attempt land, then let the note's own delay run.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_300);
    });

    expect(screen.getByRole('heading', { name: 'ChatDS' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Waiting for the server…');
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(8_000);
    });

    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Waiting for the server…');
  });
});
