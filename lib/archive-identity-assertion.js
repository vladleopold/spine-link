import { createHmac, randomBytes } from 'node:crypto';
import { readGoogleSessionCookie } from './google-session-cookie.js';

export const ARCHIVE_IDENTITY_ISSUER = 'https://spine-link.vercel.app';
export const ARCHIVE_IDENTITY_AUDIENCE = 'spine-archive';
export const ARCHIVE_IDENTITY_LIFETIME_SECONDS = 180;

function bridgeError(code, message, statusCode) {
  return Object.assign(new Error(message), { code, statusCode });
}

function normalizeHttpsOrigin(value) {
  try {
    const parsed = new URL(String(value || ''));
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password ||
        parsed.pathname !== '/' || parsed.search || parsed.hash) return '';
    return parsed.origin;
  } catch {
    return '';
  }
}

function validSubject(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 255 &&
    !/[\u0000-\u001f\u007f]/.test(value);
}

function validEmail(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 320 &&
    !/[\s\u0000-\u001f\u007f]/.test(value) && value.includes('@');
}

/**
 * Mint a short-lived spine-archive identity assertion exclusively from the
 * signed HttpOnly Spine-Link Google session cookie. Callers cannot supply
 * subject, email, issuer, audience, issue time, expiry or assertion ID.
 */
export function createArchiveIdentityAssertionFromCookie({
  cookieHeader,
  sessionSecret,
  bridgeSecret,
  originHeader,
  expectedOrigin = ARCHIVE_IDENTITY_ISSUER,
  now = Date.now(),
  lifetimeSeconds = ARCHIVE_IDENTITY_LIFETIME_SECONDS,
} = {}) {
  const trustedOrigin = normalizeHttpsOrigin(expectedOrigin);
  const requestOrigin = normalizeHttpsOrigin(originHeader);
  if (!trustedOrigin || !requestOrigin || requestOrigin !== trustedOrigin) {
    throw bridgeError('ORIGIN_FORBIDDEN', 'A same-origin request is required', 403);
  }

  const session = readGoogleSessionCookie(cookieHeader, sessionSecret, now);
  if (!session) {
    throw bridgeError('ACCOUNT_SESSION_REQUIRED', 'A valid Google account session is required', 401);
  }
  if (!validSubject(session.sub) || !validEmail(session.email) || session.email_verified !== true) {
    throw bridgeError('ACCOUNT_SESSION_INVALID', 'The Google account session is invalid', 401);
  }

  const key = String(bridgeSecret || '');
  if (key.length < 32) {
    throw bridgeError('IDENTITY_BRIDGE_UNAVAILABLE', 'The account identity bridge is not configured', 503);
  }
  if (!Number.isFinite(Number(now)) || !Number.isInteger(lifetimeSeconds) ||
      lifetimeSeconds < 30 || lifetimeSeconds > 300) {
    throw bridgeError('IDENTITY_BRIDGE_UNAVAILABLE', 'The account identity bridge configuration is invalid', 503);
  }

  const issuedAt = Math.floor(Number(now) / 1000);
  const expiresAtSeconds = issuedAt + lifetimeSeconds;
  const claims = {
    v: 1,
    iss: ARCHIVE_IDENTITY_ISSUER,
    aud: ARCHIVE_IDENTITY_AUDIENCE,
    sub: session.sub,
    email: session.email,
    email_verified: true,
    iat: issuedAt,
    exp: expiresAtSeconds,
    jti: randomBytes(16).toString('hex'),
  };
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const signature = createHmac('sha256', key).update(payload).digest('base64url');

  return Object.freeze({
    assertion: payload + '.' + signature,
    expiresAt: expiresAtSeconds * 1000,
    expiresIn: lifetimeSeconds,
  });
}
