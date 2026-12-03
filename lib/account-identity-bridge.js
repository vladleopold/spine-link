import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readGoogleSessionCookie } from './google-session-cookie.js';

const DEFAULT_ISSUER = 'https://spine-link.vercel.app';
const DEFAULT_AUDIENCE = 'spine-archive';
const ASSERTION_LIFETIME_SECONDS = 300;

function secretValue(value, label) {
  const secret = String(value || '');
  if (Buffer.byteLength(secret, 'utf8') < 32) {
    const error = new Error(label + ' must contain at least 32 bytes');
    error.statusCode = 503;
    throw error;
  }
  return secret;
}

function safeEqualText(left, right) {
  const a = Buffer.from(String(left || ''));
  const b = Buffer.from(String(right || ''));
  return a.length === b.length && timingSafeEqual(a, b);
}

export function createAccountIdentityAssertionFromCookie({
  cookieHeader,
  sessionSecret,
  bridgeSecret,
  origin,
  expectedOrigin = DEFAULT_ISSUER,
  now = Date.now(),
}) {
  const normalizedExpectedOrigin = new URL(expectedOrigin).origin;
  if (!origin || !safeEqualText(new URL(origin).origin, normalizedExpectedOrigin)) {
    const error = new Error('Same-origin request required');
    error.statusCode = 403;
    throw error;
  }

  const verifiedSession = readGoogleSessionCookie(cookieHeader, sessionSecret, now);
  if (!verifiedSession?.sub || !verifiedSession?.email || verifiedSession.email_verified !== true) {
    const error = new Error('Verified Google session required');
    error.statusCode = 401;
    throw error;
  }

  const secret = secretValue(bridgeSecret, 'ACCOUNT_IDENTITY_BRIDGE_SECRET');
  const issuedAt = Math.floor(Number(now) / 1000);
  const claims = {
    v: 1,
    iss: normalizedExpectedOrigin,
    aud: DEFAULT_AUDIENCE,
    sub: String(verifiedSession.sub),
    email: String(verifiedSession.email).toLowerCase(),
    email_verified: true,
    iat: issuedAt,
    exp: issuedAt + ASSERTION_LIFETIME_SECONDS,
    jti: randomBytes(16).toString('hex'),
  };
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const signature = createHmac('sha256', secret).update(payload).digest('base64url');
  return { token: payload + '.' + signature, expiresIn: ASSERTION_LIFETIME_SECONDS };
}

export async function accountIdentityBridgeHandler(request, response) {
  if (request.method !== 'POST') {
    response.setHeader('Allow', 'POST');
    return response.status(405).json({ error: 'Method not allowed' });
  }
  response.setHeader('Cache-Control', 'no-store, max-age=0');
  response.setHeader('Pragma', 'no-cache');
  try {
    const result = createAccountIdentityAssertionFromCookie({
      cookieHeader: request.headers?.cookie,
      sessionSecret: process.env.SPINE_LINK_SESSION_SECRET || process.env.GITHUB_TOKEN,
      bridgeSecret: process.env.ACCOUNT_IDENTITY_BRIDGE_SECRET,
      origin: request.headers?.origin,
      expectedOrigin: process.env.SPINE_LINK_PUBLIC_ORIGIN || DEFAULT_ISSUER,
    });
    return response.status(200).json({
      token: result.token,
      tokenType: 'Bearer',
      expiresIn: result.expiresIn,
    });
  } catch (error) {
    const status = Number(error?.statusCode) || 401;
    return response.status(status).json({
      error: status === 503 ? 'Identity bridge is not configured' :
        status === 403 ? 'Same-origin request required' : 'Verified Google session required',
    });
  }
}
