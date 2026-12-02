import { createHmac, randomUUID } from 'node:crypto';

const ISSUER = 'https://spine-link.vercel.app';
const AUDIENCE = 'spine-archive';
const MIN_TTL_SECONDS = 30;
const MAX_TTL_SECONDS = 300;

export function createArchiveIdentityAssertion({
  profile,
  secret,
  now = () => Date.now(),
  ttlSeconds = 180,
} = {}) {
  if (typeof secret !== 'string' || Buffer.byteLength(secret) < 32) {
    throw new Error('Archive identity bridge secret must contain at least 32 characters');
  }
  if (!Number.isInteger(ttlSeconds) || ttlSeconds < MIN_TTL_SECONDS || ttlSeconds > MAX_TTL_SECONDS) {
    throw new Error('Archive identity assertion lifetime must be between 30 and 300 seconds');
  }
  if (profile?.email_verified !== true) {
    throw new Error('A verified Google identity is required');
  }

  const subject = typeof profile?.sub === 'string' ? profile.sub.trim() : '';
  if (!subject || subject.length > 255 || /[\u0000-\u001f\u007f]/.test(subject)) {
    throw new Error('A valid stable Google subject is required');
  }

  const email = typeof profile?.email === 'string' ? profile.email.trim().toLowerCase() : '';
  if (!email || email.length > 320 || /[\u0000-\u001f\u007f]/.test(email)) {
    throw new Error('A valid verified Google email is required');
  }

  const nowMs = Number(now());
  if (!Number.isFinite(nowMs) || nowMs <= 0) {
    throw new Error('Archive identity assertion clock is invalid');
  }
  const issuedAt = Math.floor(nowMs / 1000);
  const claims = {
    v: 1,
    iss: ISSUER,
    aud: AUDIENCE,
    sub: subject,
    email,
    email_verified: true,
    iat: issuedAt,
    exp: issuedAt + ttlSeconds,
    jti: randomUUID(),
  };
  const payload = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
  const signature = createHmac('sha256', secret).update(payload).digest('base64url');

  return Object.freeze({
    assertion: payload + '.' + signature,
    expiresAt: claims.exp * 1000,
  });
}
