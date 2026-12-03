// Who is signed in, and what the server told us about itself (company, time zone, demo logins).
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { LoginResponse, MeResponse, PublicConfig, Role, UserDto } from '../../../shared/api-types.ts';
import { adoptStoredSession, api, type ApiError, getSession, onSessionEnded, SESSION_KEY, setSession, toApiError } from './api.ts';
import { setTimeZone } from './format.ts';

type Boot = { phase: 'loading' } | { phase: 'failed'; error: ApiError } | { phase: 'ready'; config: PublicConfig; user: UserDto | null };

type SessionValue = {
  config: PublicConfig;
  user: UserDto | null;
  /** Shown once on the sign-in page, for example "Your session has ended." */
  notice: string | null;
  /** True after the person chose "Sign out" (as opposed to a session that ended by itself). */
  signedOut: boolean;
  signIn: (email: string, password: string) => Promise<UserDto>;
  /** Signs in as the shared demo account of a role. It needs no password and works only on a demo site. */
  signInDemo: (role: Role) => Promise<UserDto>;
  signOut: (notice?: string) => void;
  clearNotice: () => void;
};

const SessionContext = createContext<SessionValue | null>(null);

export const STAFF: readonly Role[] = ['hr_admin', 'finance'];
export const HR: readonly Role[] = ['hr_admin'];

async function loadUser(): Promise<UserDto | null> {
  if (!getSession()) return null;
  try {
    return (await api.get<MeResponse>('/auth/me')).user;
  } catch (error) {
    const failure = toApiError(error);
    // 401: the saved session is over. Anything else is a real failure worth showing.
    if (failure.status === 401) {
      setSession(null);
      return null;
    }
    throw failure;
  }
}

type ProviderProps = {
  children: ReactNode;
  fallback: (state: { error: ApiError | null; retry: () => void }) => ReactNode;
  /** Gets the first screen ready (downloads its code) once it is known who is signed in. */
  prepare?: (user: UserDto | null) => Promise<void>;
};

export function SessionProvider({ children, fallback, prepare }: ProviderProps) {
  const [boot, setBoot] = useState<Boot>({ phase: 'loading' });
  const [notice, setNotice] = useState<string | null>(null);
  const [signedOut, setSignedOut] = useState(false);
  const [attempt, setAttempt] = useState(0);

  // Start-up: ask the server who it is and, when a session is saved, who we are.
  useEffect(() => {
    let cancelled = false;
    setBoot({ phase: 'loading' });
    const user = loadUser().then(async (found) => {
      await prepare?.(found).catch(() => undefined);
      return found;
    });
    Promise.all([api.get<PublicConfig>('/config'), user]).then(
      ([config, user]) => {
        if (cancelled) return;
        setTimeZone(config.timeZone);
        setBoot({ phase: 'ready', config, user });
      },
      (error: unknown) => {
        if (!cancelled) setBoot({ phase: 'failed', error: toApiError(error) });
      },
    );
    return () => {
      cancelled = true;
    };
    // `prepare` is the same function for the whole life of the app.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  const setUser = useCallback((user: UserDto | null) => {
    setBoot((current) => (current.phase === 'ready' ? { ...current, user } : current));
  }, []);

  const signOut = useCallback(
    (message?: string) => {
      setSession(null);
      setNotice(message ?? null);
      setSignedOut(true);
      setUser(null);
    },
    [setUser],
  );

  /** Takes over the session the server just opened, however the person signed in. */
  const adopt = useCallback(
    async (result: LoginResponse): Promise<UserDto> => {
      setSession({ token: result.token, expiresAt: result.expiresAt });
      await prepare?.(result.user).catch(() => undefined);
      setNotice(null);
      setSignedOut(false);
      setUser(result.user);
      return result.user;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [setUser],
  );

  // Signing in twice is harmless, so both requests may be repeated while the server wakes up.
  const signIn = useCallback(async (email: string, password: string): Promise<UserDto> => adopt(await api.post<LoginResponse>('/auth/login', { email, password }, { repeatable: true })), [adopt]);
  const signInDemo = useCallback(async (role: Role): Promise<UserDto> => adopt(await api.post<LoginResponse>('/auth/demo-login', { role }, { repeatable: true })), [adopt]);

  // The server ended the session (expired, password changed, account deactivated).
  useEffect(() => {
    onSessionEnded((message) => {
      setNotice(message);
      setUser(null);
    });
    return () => onSessionEnded(null);
  }, [setUser]);

  // Another tab of this browser signed in or out: follow it, so two tabs never show two people.
  useEffect(() => {
    function onStorage(event: StorageEvent): void {
      if (event.key !== SESSION_KEY) return;
      const before = boot.phase === 'ready' ? boot.user : null;
      if (!adoptStoredSession()) {
        if (before) setUser(null);
        return;
      }
      loadUser().then(
        (user) => {
          if (before && user && before.id !== user.id) window.location.assign('/');
          else setUser(user);
        },
        () => undefined,
      );
    }
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [boot, setUser]);

  const clearNotice = useCallback(() => setNotice(null), []);
  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  const value = useMemo<SessionValue | null>(
    () => (boot.phase === 'ready' ? { config: boot.config, user: boot.user, notice, signedOut, signIn, signInDemo, signOut, clearNotice } : null),
    [boot, notice, signedOut, signIn, signInDemo, signOut, clearNotice],
  );

  if (!value) return <>{fallback({ error: boot.phase === 'failed' ? boot.error : null, retry })}</>;
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error('useSession must be used inside <SessionProvider>');
  return value;
}

/** The signed-in person. Use only on screens behind the sign-in check. */
export function useUser(): UserDto {
  const { user } = useSession();
  if (!user) throw new Error('This screen needs a signed-in user');
  return user;
}