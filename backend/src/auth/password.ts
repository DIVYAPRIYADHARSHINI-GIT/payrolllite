// Password hashing with scrypt (Node's built-in crypto, so there is no native add-on to compile on the host).
// Stored format: scrypt$N$r$p$<salt base64url>$<hash base64url>
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

const KEY_LENGTH = 64;
const SALT_LENGTH = 16;
// Upper bound accepted when verifying a stored hash: 2^17 needs 128 MB, which still fits a 512 MB instance.
const MAX_N = 1 << 17;

export type ScryptParams = { N: number; r: number; p: number };

// N = 2^15 uses 32 MB per hash. Hashing is serialised (see below), so a burst of sign-ins
// cannot exhaust the 512 MB of a free instance.
export const STRONG: ScryptParams = { N: 32768, r: 8, p: 1 };
// Used only by automated tests (FAST_PASSWORD_HASH, ignored in production).
export const FAST: ScryptParams = { N: 1024, r: 8, p: 1 };

let active: ScryptParams = STRONG;

export function setPasswordParams(params: ScryptParams): void {
  active = params;
  dummy = null;
}

function derive(password: string, salt: Buffer, { N, r, p }: ScryptParams): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password.normalize('NFKC'), salt, KEY_LENGTH, { N, r, p, maxmem: 256 * N * r }, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

// One hash at a time: keeps peak memory flat however many people sign in at once.
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job, job);
  queue = run.catch(() => undefined);
  return run;
}

export function hashPassword(password: string): Promise<string> {
  return serial(async () => {
    const salt = randomBytes(SALT_LENGTH);
    const key = await derive(password, salt, active);
    return `scrypt$${active.N}$${active.r}$${active.p}$${salt.toString('base64url')}$${key.toString('base64url')}`;
  });
}

export function verifyPassword(password: string, stored: string): Promise<boolean> {
  return serial(async () => {
    const parts = stored.split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const N = Number(parts[1]);
    const r = Number(parts[2]);
    const p = Number(parts[3]);
    if (!Number.isInteger(N) || N < 2 || N > MAX_N || (N & (N - 1)) !== 0 || r !== 8 || p !== 1) return false;
    const salt = Buffer.from(parts[4] ?? '', 'base64url');
    const expected = Buffer.from(parts[5] ?? '', 'base64url');
    if (salt.length !== SALT_LENGTH || expected.length !== KEY_LENGTH) return false;
    const key = await derive(password, salt, { N, r, p });
    return timingSafeEqual(key, expected);
  });
}

// A real hash of a random password. Verifying against it when the email is unknown makes
// "no such account" take as long as "wrong password", so timing does not reveal who has an account.
let dummy: Promise<string> | null = null;
export function dummyHash(): Promise<string> {
  dummy ??= hashPassword(randomBytes(24).toString('base64url'));
  return dummy;
}

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

/** Returns what is wrong with a new password, or null when it is acceptable. */
export function passwordProblem(password: string): string | null {
  if (password.length < PASSWORD_MIN) return `The password must be at least ${PASSWORD_MIN} characters long.`;
  if (password.length > PASSWORD_MAX) return `The password can be at most ${PASSWORD_MAX} characters long.`;
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) return 'The password must contain at least one letter and one number.';
  return null;
}
