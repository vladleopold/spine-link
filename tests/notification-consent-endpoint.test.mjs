import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { normalizeConsentEmail } from '../supabase/functions/notification-consent/validation.mjs';

const source = fs.readFileSync(
  new URL('../supabase/functions/notification-consent/index.ts', import.meta.url),
  'utf8',
);
const app = fs.readFileSync(new URL('../src/SpineApp.tsx', import.meta.url), 'utf8');

test('normalizes user-supplied email without requiring an OAuth identity', () => {
  assert.equal(normalizeConsentEmail('  Person+spine@Example.COM  '), 'person+spine@example.com');
  assert.equal(normalizeConsentEmail(''), null);
  assert.equal(normalizeConsentEmail('not-an-email'), null);
  assert.equal(normalizeConsentEmail('a'.repeat(250) + '@example.com'), null);
  assert.equal(normalizeConsentEmail('bad\n@example.com'), null);
});

test('consent endpoint accepts a validated email and does not require Google OAuth', () => {
  assert.match(source, /normalizeConsentEmail\(body\.email\)/);
  assert.doesNotMatch(source, /www\.googleapis\.com\/oauth2\/v3\/userinfo/);
  assert.doesNotMatch(source, /VERIFIED_GOOGLE_EMAIL_REQUIRED|GOOGLE_TOKEN_REJECTED/);
  assert.doesNotMatch(source, /const accessToken\s*=/);
});

test('registration readiness includes worker, schedule, provider and both Vault keys', () => {
  assert.match(source, /NOTIFICATION_DELIVERY_WORKER_IMPLEMENTED = true/);
  assert.match(source, /isNotificationWorkerScheduled\(config\)/);
  assert.match(source, /notification_email_crypto_status/);
  assert.match(source, /notification_worker_crypto_status/);
  assert.match(source, /registrationReady:\s*ready/);
  assert.match(source, /config\.emailProviderConfigured/);
  assert.match(source, /workerScheduled/);
});

test('registration remains blocked until provider and Vault crypto are ready', () => {
  assert.match(source, /!NOTIFICATION_DELIVERY_WORKER_IMPLEMENTED\s*\|\|\s*!config\.emailProviderConfigured/);
  assert.match(source, /getCryptoMaterial\(config\)/);
  assert.match(source, /NOTIFICATION_DELIVERY_NOT_CONFIGURED/);
  assert.match(source, /NOTIFICATION_CRYPTO_NOT_CONFIGURED/);
});

test('consent is explicit and scoped to upload status', () => {
  assert.match(source, /body\.consent !== true/);
  assert.match(source, /body\.purpose !== "upload_status"/);
  assert.match(source, /p_consent_purpose: "upload_status"/);
  assert.match(source, /p_consented_at/);
});

test('email is encrypted and indexed with keyed HMAC, never stored in plaintext', () => {
  assert.match(source, /notification_consent_crypto_material/);
  assert.match(source, /readVaultCryptoMaterial/);
  assert.match(source, /AES-GCM/);
  assert.match(source, /HMAC/);
  assert.match(source, /p_email_ciphertext: bytea\(ciphertext\)/);
  assert.match(source, /p_email_lookup_hmac: lookup/);
  assert.doesNotMatch(source, /p_email\s*:/);
  assert.doesNotMatch(source, /console\.(?:log|info|warn|error)\([^)]*email/i);
});

test('verification token is random, hashed, single-use and expiry-bound', () => {
  assert.match(source, /crypto\.getRandomValues/);
  assert.match(source, /SHA-256/);
  assert.match(source, /p_verification_token_hash/);
  assert.match(source, /verification_expires_at/);
  assert.match(source, /verify_notification_contact/);
  assert.match(source, /This link expires in 24 hours/);
});

test('rate limiting returns HTTP 429 without creating an unverified contact', () => {
  assert.match(source, /registered === null/);
  assert.match(source, /VERIFICATION_RATE_LIMITED/);
  assert.match(source, /}, 429, corsOrigin/);
});

test('provider failure revokes pending contact and endpoint responses are not cacheable', () => {
  assert.match(source, /revoke_notification_contact/);
  assert.match(source, /RESEND_API_KEY/);
  assert.match(source, /Cache-Control/);
  assert.match(source, /no-store/);
  assert.doesNotMatch(source, /console\.log\([^)]*(?:token|email|key)/i);
});

test('upload consent email is available without Google sign-in', () => {
  assert.match(app, /notificationEmail/);
  assert.match(app, /notificationConsentAvailable &&/);
  assert.doesNotMatch(app, /googleUser && notificationConsentAvailable/);
});

test('successful upload sends explicit typed email without an OAuth bearer token', () => {
  const start = app.indexOf('} else if (notificationConsent && notificationEmail.trim()) {');
  assert.ok(start >= 0, 'email registration should run after a successful upload');
  const section = app.slice(start, start + 1800);
  assert.match(section, /consent: true/);
  assert.match(section, /purpose: "upload_status"/);
  assert.match(section, /email: notificationEmail\.trim\(\)/);
  assert.equal(section.includes('Authorization:'), false);
});
