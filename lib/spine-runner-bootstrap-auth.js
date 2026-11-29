import { createHmac, timingSafeEqual } from 'node:crypto';

const MAX_BOOTSTRAP_WINDOW_SECONDS = 180;

export function verifyRunnerRegistrationSignature({
  secret,
  expires,
  signature,
  now = Math.floor(Date.now() / 1000),
} = {}) {
  const secretValue = String(secret || '');
  const expiresValue = String(expires || '');
  const signatureValue = String(signature || '').trim().toLowerCase();

  if (Buffer.byteLength(secretValue, 'utf8') < 32) return false;
  if (!/^\d{10}$/.test(expiresValue)) return false;
  if (!/^[a-f0-9]{64}$/.test(signatureValue)) return false;

  const expiresAt = Number(expiresValue);
  const currentTime = Number(now);
  if (!Number.isSafeInteger(expiresAt) || !Number.isSafeInteger(currentTime)) return false;
  if (expiresAt <= currentTime || expiresAt > currentTime + MAX_BOOTSTRAP_WINDOW_SECONDS) return false;

  const expected = createHmac('sha256', secretValue)
    .update(`spine-runner-registration:${expiresValue}`)
    .digest();
  const supplied = Buffer.from(signatureValue, 'hex');
  return timingSafeEqual(expected, supplied);
}
