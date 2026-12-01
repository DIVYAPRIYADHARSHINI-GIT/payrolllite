// JWT access tokens (HS256).
//
// A token only says who the person is. The role and the account state are read from the database
// on every request (see middleware/auth.ts), so a role change or a deactivation takes effect at once.
// The token also carries the account's token version: changing or resetting a password raises that
// version, which ends every token issued before.
import { SignJWT, jwtVerify } from 'jose';
import { now as clockNow } from '../clock.ts';

const ISSUER = 'payrolllite';
const AUDIENCE = 'payrolllite-web';

let key: Uint8Array | null = null;
let lifetimeHours = 8;

export function initTokens(secret: string, expiresHours: number): void {
  key = new TextEncoder().encode(secret);
  lifetimeHours = expiresHours;
}

function secretKey(): Uint8Array {
  if (!key) throw new Error('Tokens are not initialised');
  return key;
}

export type TokenClaims = { userId: number; tokenVersion: number };

export async function issueToken(claims: TokenClaims, now: Date = clockNow()): Promise<{ token: string; expiresAt: string }> {
  const expires = new Date(now.getTime() + lifetimeHours * 3_600_000);
  const token = await new SignJWT({ tv: claims.tokenVersion })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(String(claims.userId))
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt(now)
    .setExpirationTime(expires)
    .sign(secretKey());
  return { token, expiresAt: expires.toISOString() };
}

/** Returns the claims of a valid token, or null when it is malformed, forged, expired or for another audience. */
export async function readToken(token: string): Promise<TokenClaims | null> {
  if (!token || token.length > 2048) return null;
  try {
    // The expiry is checked against the application clock, the same clock the token was issued with.
    const { payload } = await jwtVerify(token, secretKey(), { algorithms: ['HS256'], issuer: ISSUER, audience: AUDIENCE, currentDate: clockNow() });
    const userId = Number(payload.sub);
    const tokenVersion = payload.tv;
    if (!Number.isSafeInteger(userId) || userId <= 0) return null;
    if (typeof tokenVersion !== 'number' || !Number.isInteger(tokenVersion)) return null;
    return { userId, tokenVersion };
  } catch {
    return null;
  }
}
