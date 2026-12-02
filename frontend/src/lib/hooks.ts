import { useCallback, useEffect, useRef, useState } from 'react';
import { type ApiError, toApiError } from './api.ts';

export type Loaded<T> = {
  data: T | null;
  error: ApiError | null;
  /** True during the first load, while there is nothing to show yet. */
  loading: boolean;
  /** True while newer data is being fetched and the earlier data is still on screen. */
  refreshing: boolean;
  reload: () => void;
  setData: (next: T) => void;
};

/**
 * Loads data when the screen opens and again whenever `deps` change.
 * An answer that arrives after a newer request was started is ignored.
 */
export function useLoad<T>(load: (signal: AbortSignal) => Promise<T>, deps: readonly unknown[]): Loaded<T> {
  const [state, setState] = useState<{ data: T | null; error: ApiError | null; busy: boolean }>({ data: null, error: null, busy: true });
  const [turn, setTurn] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setState((previous) => ({ ...previous, error: null, busy: true }));
    load(controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) setState({ data, error: null, busy: false });
      },
      (error: unknown) => {
        if (!controller.signal.aborted) setState((previous) => ({ data: previous.data, error: toApiError(error), busy: false }));
      },
    );
    return () => controller.abort();
    // `load` is rebuilt on every render; `deps` says when its inputs really changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, turn]);

  const reload = useCallback(() => setTurn((value) => value + 1), []);
  const setData = useCallback((next: T) => setState({ data: next, error: null, busy: false }), []);

  return { data: state.data, error: state.error, loading: state.busy && state.data === null, refreshing: state.busy && state.data !== null, reload, setData };
}

export type Action<A extends unknown[]> = {
  /** Runs the action. Resolves to true when it worked; a failure is kept in `error`. */
  run: (...args: A) => Promise<boolean>;
  busy: boolean;
  error: ApiError | null;
  clear: () => void;
};

/** Wraps a save, delete or workflow step: one run at a time, with its busy state and its error. */
export function useAction<A extends unknown[]>(action: (...args: A) => Promise<void>): Action<A> {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const running = useRef(false);
  const latest = useRef(action);
  useEffect(() => {
    latest.current = action;
  });

  const run = useCallback(async (...args: A): Promise<boolean> => {
    if (running.current) return false;
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      await latest.current(...args);
      return true;
    } catch (caught) {
      setError(toApiError(caught));
      return false;
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, []);
  const clear = useCallback(() => setError(null), []);

  return { run, busy, error, clear };
}

/** The latest value, but only after it has stopped changing for `delay` ms (search boxes). */
export function useDebounced<T>(value: T, delay = 300): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return settled;
}

/** Sets the browser tab title while a screen is open. */
export function useTitle(title: string): void {
  useEffect(() => {
    document.title = title ? `${title} · PayrollLite` : 'PayrollLite';
  }, [title]);
}

export type Theme = 'light' | 'dark';

/** Light or dark mode. The choice is remembered in this browser. */
export function useTheme(): [Theme, (next: Theme) => void] {
  const [theme, setThemeState] = useState<Theme>(() => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'));
  const setTheme = useCallback((next: Theme) => {
    document.documentElement.dataset.theme = next;
    try {
      window.localStorage.setItem('payrolllite.theme', next);
    } catch {
      // Storage can be blocked; the choice then lasts until the page is closed.
    }
    setThemeState(next);
  }, []);
  return [theme, setTheme];
}