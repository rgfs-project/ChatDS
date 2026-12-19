import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { PublicUserDto, SessionDto } from '@shared/api';
import { ApiError, setCsrfToken, subscribeUnauthorized } from '../api/client';
import { api } from '../api/endpoints';

export type AuthStatus = 'unknown' | 'authenticated' | 'unauthenticated';

interface AuthState {
  status: AuthStatus;
  user: PublicUserDto | null;
  registrationMode: 'open' | 'closed';
  sessionError: ApiError | null;
  sessionExpired: boolean;
  sessionNotice: string | null;
  sessionEpoch: number;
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

const SESSION_RETRY_DELAYS_MS = [200, 400];

const INITIAL_STATE: AuthState = {
  status: 'unknown',
  user: null,
  registrationMode: 'closed',
  sessionError: null,
  sessionExpired: false,
  sessionNotice: null,
  sessionEpoch: 0,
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
      sessionError: null,
      sessionExpired: false,
      sessionNotice: options.notice ?? null,
      sessionEpoch: sameUser ? previous.sessionEpoch : previous.sessionEpoch + 1,
    };
  }
  return {
    ...previous,
    status: 'unauthenticated',
    user: null,
    registrationMode: session.registrationMode,
    sessionError: null,
    sessionExpired: options.expired ?? previous.sessionExpired,
    sessionNotice: options.notice ?? previous.sessionNotice,
  };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>(INITIAL_STATE);

  const fetchSession = useCallback(async (): Promise<void> => {
    const attempt = async (retry: number): Promise<void> => {
      try {
        const session = await api.session();
        setCsrfToken(session.csrfToken);
        setState((previous) => applySession(previous, session));
      } catch (error) {
        const apiError =
          error instanceof ApiError ? error : new ApiError('UNKNOWN', 'Unknown error');
        // A reload can catch the server mid-restart or the network mid-blink.
        // Retrying keeps the boot screen up instead of flashing the sign-in
        // form, which would look like a spurious sign-out.
        const transient = apiError.code === 'NETWORK' || apiError.code === 'UNKNOWN';
        const delay = SESSION_RETRY_DELAYS_MS[retry];
        if (transient && delay !== undefined) {
          await new Promise((resolve) => {
            window.setTimeout(resolve, delay);
          });
          await attempt(retry + 1);
          return;
        }
        setCsrfToken(null);
        setState((previous) => ({
          ...previous,
          status: 'unauthenticated',
          user: null,
          sessionError: apiError,
        }));
      }
    };
    await attempt(0);
  }, []);

  useEffect(() => {
    void fetchSession();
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
            sessionError: null,
            sessionExpired: true,
            sessionNotice: null,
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
        sessionError: null,
        sessionExpired: false,
        sessionNotice: null,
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
    setState((previous) => ({
      ...previous,
      status: 'unknown',
      sessionError: null,
    }));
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
