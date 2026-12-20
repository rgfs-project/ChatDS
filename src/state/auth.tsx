import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import type { PublicUserDto, SessionDto } from '@shared/api';
import { ApiError, setCsrfToken, subscribeUnauthorized } from '../api/client';
import { api } from '../api/endpoints';

export type AuthStatus = 'unknown' | 'authenticated' | 'unauthenticated';

interface AuthState {
  status: AuthStatus;
  user: PublicUserDto | null;
  registrationMode: 'open' | 'closed';
  sessionExpired: boolean;
  sessionNotice: string | null;
  sessionEpoch: number;
  /**
   * The session check has not had an answer yet: the server is restarting, the
   * network blinked, or a proxy is between us. It says nothing about whether
   * anyone is signed in, so the boot screen keeps its wordmark and reports the
   * wait instead of handing over to the sign-in form.
   */
  sessionUnreachable: boolean;
}

interface AuthContextValue extends AuthState {
  login: (username: string, password: string) => Promise<void>;
  register: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  retrySession: () => void;
  revalidateSession: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/**
 * A dev server restarting under a reload, a laptop waking, a VPN coming back:
 * the first attempt fails and the server is up again a second or two later. The
 * retries below cover half a minute on their own, so the common case never
 * reaches the reader; past that the boot screen offers the retry as a button.
 */
const SESSION_RETRY_DELAYS_MS = [
  250, 500, 750, 1000, 1500, 2000, 3000, 3000, 3000, 3000, 3000, 3000, 3000, 3000, 3000,
];

const INITIAL_STATE: AuthState = {
  status: 'unknown',
  user: null,
  registrationMode: 'closed',
  sessionExpired: false,
  sessionNotice: null,
  sessionEpoch: 0,
  sessionUnreachable: false,
};

function applySession(
  previous: AuthState,
  session: SessionDto,
  options: { expired?: boolean; notice?: string | null } = {},
): AuthState {
  if (session.authenticated && session.user) {
    const sameUser = previous.status === 'authenticated' && previous.user?.id === session.user.id;
    return {
      ...previous,
      status: 'authenticated',
      user: session.user,
      registrationMode: session.registrationMode,
      sessionExpired: false,
      sessionNotice: options.notice ?? null,
      sessionUnreachable: false,
      sessionEpoch: sameUser ? previous.sessionEpoch : previous.sessionEpoch + 1,
    };
  }
  return {
    ...previous,
    status: 'unauthenticated',
    user: null,
    registrationMode: session.registrationMode,
    sessionExpired: options.expired ?? previous.sessionExpired,
    sessionNotice: options.notice ?? previous.sessionNotice,
    sessionUnreachable: false,
  };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>(INITIAL_STATE);
  // Every round of attempts takes a number; a later round (a retry the reader
  // pressed) supersedes the one still sleeping, and an unmount ends it.
  const generation = useRef(0);

  const fetchSession = useCallback(async (): Promise<void> => {
    const round = ++generation.current;

    const attempt = async (retry: number): Promise<void> => {
      if (generation.current !== round) return;
      try {
        const session = await api.session();
        if (generation.current !== round) return;
        setCsrfToken(session.csrfToken);
        setState((previous) => applySession(previous, session));
      } catch (error) {
        if (generation.current !== round) return;
        const apiError =
          error instanceof ApiError ? error : new ApiError('UNKNOWN', 'Unknown error');
        // A superseded request says nothing; a 401 is an answer, not an outage.
        if (apiError.code === 'ABORTED' || apiError.code === 'STALE') return;
        if (apiError.status === 401 || apiError.code === 'UNAUTHENTICATED') {
          setCsrfToken(null);
          setState((previous) => ({
            ...previous,
            status: 'unauthenticated',
            user: null,
            sessionUnreachable: false,
          }));
          return;
        }
        // The session route answers 200 signed in or out, so a failure means
        // the server did not answer. Retrying behind the boot screen keeps a
        // restart from looking like a sign-out.
        setState((previous) => {
          // Never send a signed-in window back to the boot screen over a blip.
          if (previous.status === 'authenticated') return previous;
          if (previous.status === 'unknown' && previous.sessionUnreachable) return previous;
          return { ...previous, status: 'unknown', sessionUnreachable: true };
        });
        const delay = SESSION_RETRY_DELAYS_MS[retry];
        if (delay === undefined) return;
        await new Promise<void>((resolve) => {
          window.setTimeout(resolve, delay);
        });
        await attempt(retry + 1);
      }
    };

    await attempt(0);
  }, []);

  useEffect(() => {
    void fetchSession();
    return () => {
      generation.current += 1;
    };
  }, [fetchSession]);

  useEffect(
    () =>
      subscribeUnauthorized(() => {
        setCsrfToken(null);
        setState((previous) => {
          if (previous.status !== 'authenticated') return previous;
          return {
            ...previous,
            status: 'unauthenticated',
            user: null,
            sessionExpired: true,
            sessionNotice: null,
            sessionUnreachable: false,
          };
        });
      }),
    [],
  );

  const login = useCallback(async (username: string, password: string) => {
    const session = await api.login(username, password);
    setCsrfToken(session.csrfToken);
    setState((previous) => applySession(previous, session, { expired: false, notice: null }));
  }, []);

  const register = useCallback(async (username: string, password: string) => {
    const session = await api.register(username, password);
    setCsrfToken(session.csrfToken);
    setState((previous) => applySession(previous, session, { expired: false, notice: null }));
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      // A failed logout still clears the client; the cookie will expire server-side.
    } finally {
      setCsrfToken(null);
      setState((previous) => ({
        ...previous,
        status: 'unauthenticated',
        user: null,
        sessionExpired: false,
        sessionNotice: null,
        sessionUnreachable: false,
      }));
    }
  }, []);

  const changePassword = useCallback(async (currentPassword: string, newPassword: string) => {
    await api.changePassword(currentPassword, newPassword);
    // Other sessions are revoked, but the server deliberately keeps the session
    // that made the change alive. Re-read it instead of assuming a sign-out.
    setState((previous) => ({ ...previous, sessionNotice: 'Password changed.' }));
    try {
      const session = await api.session();
      setCsrfToken(session.csrfToken);
      setState((previous) =>
        applySession(previous, session, {
          notice: session.authenticated
            ? 'Password changed.'
            : 'Password changed. Sign in again to continue.',
        }),
      );
    } catch {
      // A transient failure is not proof that the session ended. A later 401
      // still flips auth through subscribeUnauthorized.
    }
  }, []);

  const retrySession = useCallback(() => {
    setState((previous) => ({ ...previous, status: 'unknown' }));
    void fetchSession();
  }, [fetchSession]);

  const revalidateSession = useCallback(async () => {
    try {
      const session = await api.session();
      setCsrfToken(session.csrfToken);
      setState((previous) => applySession(previous, session));
    } catch {
      // A transient network failure is not proof that the session ended. A 401
      // from any request still flips auth through subscribeUnauthorized.
    }
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      ...state,
      login,
      register,
      logout,
      changePassword,
      retrySession,
      revalidateSession,
    }),
    [state, login, register, logout, changePassword, retrySession, revalidateSession],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside AuthProvider');
  return value;
}
