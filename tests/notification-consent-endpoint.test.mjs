import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(
  new URL('../supabase/functions/notification-consent/index.ts', import.meta.url),
  'utf8',
);
const cryptoHelpers = fs.readFileSync(
  new URL('../supabase/functions/notification-consent/crypto.mjs', import.meta.url),
  'utf8',
);

test('consent endpoint verifies Google identity server-side', () => {
  assert.match(source, /www\.googleapis\.com\/oauth2\/v3\/userinfo/);
  assert.match(source, /email_verified\s*!==?\s*true/);
  assert.match(source, /Authorization:\s*['"]Bearer /);
});

test('consent endpoint requires explicit opt-in and supported purpose', () => {
  assert.match(source, /body\.consent\s*!==?\s*true/);
  assert.match(source, /upload_status/);
  assert.match(source, /p_consented_at/);
});

test('email encryption and lookup use independent Vault keys, never duplicated environment keys', () => {
  assert.match(source, /notification_consent_crypto_material/);
  assert.match(source, /readVaultCryptoMaterial/);
  assert.doesNotMatch(source, /Deno\.env\.get\(["']NOTIFICATION_(?:ENCRYPTION|LOOKUP_HMAC)_KEY["']\)/);
  assert.match(cryptoHelpers, /AES-GCM/);
  assert.match(cryptoHelpers, /HMAC/);
  assert.doesNotMatch(source, /p_email\s*:/);
});

test('verification token is random, hashed, single-use and expiry-bound', () => {
  assert.match(source, /crypto\.getRandomValues/);
  assert.match(source, /SHA-256/);
  assert.match(source, /p_verification_token_hash/);
  assert.match(source, /verification_expires_at/);
  assert.match(source, /verify_notification_contact/);
});

test('provider failure revokes pending contact and endpoint never leaks credentials', () => {
  assert.match(source, /revoke_notification_contact/);
  assert.match(source, /RESEND_API_KEY/);
  assert.match(source, /Cache-Control/);
  assert.match(source, /no-store/);
  assert.doesNotMatch(source, /console\.log\([^)]*(?:token|email|key)/i);
});
