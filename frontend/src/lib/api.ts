// The one place that talks to the PayrollLite API: address, sign-in token, errors, retries
// while the server wakes up, and file downloads.
import type { ApiErrorBody, TokenResponse } from '../../../shared/api-types.ts';

const configured = (import.meta.env.VITE_API_URL ?? '').trim().replace(/\/+$/, '');
/**
 * A production build always has VITE_API_URL (the build stops without it). The local fallback
 * exists only in development, so a deployed site contains no address of anybody's own computer.
 */
export const API_URL = configured || (import.meta.env.DEV ? 'http://localhost:4340' : '');

/** A failed request. `fields` maps a form field to its problem; `code` is stable and safe to branch on. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields: Record<string, string>;
  readonly details: unknown;
  readonly requestId: string | null;

  constructor(status: number, code: string, message: string, extra: { fields?: Record<string, string>; details?: unknown; requestId?: string | null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.fields = extra.fields ?? {};
    this.details = extra.details;
    this.requestId = extra.requestId ?? null;
  }
}

/** Turns anything thrown into an ApiError, so screens can always show `error.message`. */
export function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  const message = error instanceof Error && error.message ? error.message : 'Something went wrong. Please try again.';
  return new ApiError(0, 'client', message);
}

// ---- sign-in session -----------------------------------------------------------------------

export type Session = { token: string; expiresAt: string };
export const SESSION_KEY = 'payrolllite.session';

function readStored(): Session | null {
  try {
    const raw = window.localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<Session>;
    if (typeof value.token !== 'string' || typeof value.expiresAt !== 'string') return null;
    if (!(Date.parse(value.expiresAt) > Date.now())) return null;
    return { token: value.token, expiresAt: value.expiresAt };
  } catch {
    return null;
  }
}

let session: Session | null = readStored();

export const getSession = (): Session | null => session;

export function setSession(next: Session | null): void {
  session = next;
  try {
    if (next) window.localStorage.setItem(SESSION_KEY, JSON.stringify(next));
    else window.localStorage.removeItem(SESSION_KEY);
  } catch {
    // Storage can be blocked. The session then lasts until the page is closed.
  }
}

/** Takes over the session another browser tab saved (after it signed in, out, or renewed the token). */
export function adoptStoredSession(): Session | null {
  session = readStored();
  return session;
}

let sessionEnded: ((message: string) => void) | null = null;
/** Called when the server says the session is over (expired, password changed, account deactivated). */
export function onSessionEnded(handler: ((message: string) => void) | null): void {
  sessionEnded = handler;
}

// ---- "the server is waking up" -------------------------------------------------------------

// The API runs on a free plan that sleeps when idle; the first request afterwards can take a few
// minutes. Screens subscribe to this to show a notice instead of looking frozen.
let slowRequests = 0;
const slowListeners = new Set<() => void>();

function changeSlow(delta: number): void {
  slowRequests += delta;
  for (const listener of slowListeners) listener();
}

export const serverStatus = {
  subscribe(listener: () => void): () => void {
    slowListeners.add(listener);
    return () => {
      slowListeners.delete(listener);
    };
  },
  isSlow: (): boolean => slowRequests > 0,
};

// ---- requests ------------------------------------------------------------------------------

export type Query = Record<string, string | number | boolean | null | undefined>;
export type RequestOptions = {
  query?: Query;
  body?: unknown;
  signal?: AbortSignal;
  /** True when sending the request twice is harmless. GET requests always are. */
  repeatable?: boolean;
};

const SLOW_AFTER_MS = 3_000;
// How long a request that is safe to repeat keeps trying while the server does not answer.
// Waking the sleeping free server took 18 seconds on one measured visit and more than 90 seconds
// on another, so this is roomy on purpose: giving up after 90 seconds showed "PayrollLite could
// not start" to a patient visitor.
const GIVE_UP_AFTER_MS = 240_000;
const RENEW_WHEN_LEFT_MS = 60 * 60_000;

function address(path: string, query?: Query): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue;
    params.set(key, String(value));
  }
  const text = params.toString();
  return `${API_URL}/api${path}${text ? `?${text}` : ''}`;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        window.clearTimeout(timer);
        reject(signal.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError'));
      },
      { once: true },
    );
  });
}

async function errorCode(response: Response): Promise<string> {
  try {
    const body = (await response.clone().json()) as ApiErrorBody;
    return body.error?.code ?? '';
  } catch {
    return '';
  }
}

async function send(method: string, path: string, options: RequestOptions = {}): Promise<Response> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (session) headers.Authorization = `Bearer ${session.token}`;
  let body: string | undefined;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }
  const repeatable = options.repeatable ?? method === 'GET';
  const started = Date.now();

  let markedSlow = false;
  const slowTimer = window.setTimeout(() => {
    markedSlow = true;
    changeSlow(1);
  }, SLOW_AFTER_MS);

  try {
    for (let attempt = 0; ; attempt += 1) {
      let response: Response | null = null;
      try {
        // No `cache` option here on purpose. The API marks every answer "no-store" itself, and asking
        // the browser to bypass its cache would also make it repeat the cross-origin permission check
        // (an extra OPTIONS request) before every single request.
        response = await fetch(address(path, options.query), { method, headers, body, signal: options.signal });
      } catch (error) {
        if (options.signal?.aborted) throw error;
      }
      // No answer, or 502/503/504: the hosting proxy answers like this while the server wakes up.
      const notAnswered = response === null || response.status === 502 || response.status === 503 || response.status === 504;
      if (response !== null && !notAnswered) return response;

      // 503 "starting" is the server itself saying it has not handled the request: always safe to repeat.
      const notHandled = response !== null && response.status === 503 && (await errorCode(response)) === 'starting';
      const outOfTime = Date.now() - started > GIVE_UP_AFTER_MS;
      if ((!repeatable && !notHandled) || outOfTime) {
        if (response !== null) return response;
        throw new ApiError(0, 'network', 'The server could not be reached. Check your internet connection and try again.');
      }
      await sleep(Math.min(1_500 + attempt * 1_000, 5_000), options.signal);
    }
  } finally {
    window.clearTimeout(slowTimer);
    if (markedSlow) changeSlow(-1);
  }
}

function defaultMessage(status: number): string {
  if (status === 502 || status === 503 || status === 504) return 'The server is not available right now. Please try again in a minute.';
  if (status === 429) return 'Too many requests. Please wait a moment and try again.';
  if (status === 413) return 'That is too large to send.';
  if (status === 404) return 'This could not be found.';
  return `Something went wrong (error ${status}). Please try again.`;
}

async function read<T>(response: Response): Promise<T> {
  const isJson = (response.headers.get('content-type') ?? '').includes('json');
  if (response.ok) {
    if (response.status === 204 || !isJson) return undefined as T;
    return (await response.json()) as T;
  }
  let parsed: ApiErrorBody | null = null;
  if (isJson) {
    try {
      parsed = (await response.json()) as ApiErrorBody;
    } catch {
      parsed = null;
    }
  }
  const info = parsed?.error;
  const error = new ApiError(response.status, info?.code ?? `http_${response.status}`, info?.message ?? defaultMessage(response.status), {
    fields: info?.fields,
    details: info?.details,
    requestId: info?.requestId ?? null,
  });
  if (response.status === 401 && error.code === 'unauthorized' && getSession()) {
    setSession(null);
    sessionEnded?.(error.message);
  }
  throw error;
}

let renewing = false;

/** Renews the token when less than an hour is left, so somebody at work is not signed out mid-task. */
async function keepSessionFresh(): Promise<void> {
  const current = getSession();
  if (!current || renewing) return;
  const left = Date.parse(current.expiresAt) - Date.now();
  if (left > RENEW_WHEN_LEFT_MS || left <= 0) return;
  renewing = true;
  try {
    const response = await send('POST', '/auth/refresh', { repeatable: true });
    if (response.ok && getSession()?.token === current.token) {
      const next = (await response.json()) as TokenResponse;
      setSession({ token: next.token, expiresAt: next.expiresAt });
    }
  } catch {
    // The current token stays in use until it ends.
  } finally {
    renewing = false;
  }
}

async function request<T>(method: string, path: string, options?: RequestOptions): Promise<T> {
  const result = await read<T>(await send(method, path, options));
  void keepSessionFresh();
  return result;
}

function saveFile(blob: Blob, name: string): void {
  const href = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = href;
  link.download = name;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(href), 60_000);
}

/** Downloads a file (PDF or CSV) with the sign-in token and saves it under the name the server gave it. */
async function download(path: string, query?: Query): Promise<string> {
  const response = await send('GET', path, { query });
  if (!response.ok) return read<never>(response);
  const blob = await response.blob();
  const name = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? 'download';
  saveFile(blob, name);
  return name;
}

export const api = {
  get: <T>(path: string, query?: Query, signal?: AbortSignal): Promise<T> => request<T>('GET', path, { query, signal }),
  post: <T>(path: string, body?: unknown, options?: Pick<RequestOptions, 'repeatable'>): Promise<T> => request<T>('POST', path, { body: body ?? {}, ...options }),
  put: <T>(path: string, body: unknown): Promise<T> => request<T>('PUT', path, { body }),
  patch: <T>(path: string, body: unknown): Promise<T> => request<T>('PATCH', path, { body }),
  del: (path: string): Promise<void> => request<void>('DELETE', path),
  download,
};