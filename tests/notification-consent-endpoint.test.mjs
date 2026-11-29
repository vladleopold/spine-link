import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  normalizeConsentEmail,
} from '../supabase/functions/notification-consent/validation.mjs';

const source = fs.readFileSync(
  new URL('../supabase/functions/notification-consent/index.ts', import.meta.url),
  'utf8',
);
const app = fs.readFileSync(new URL('../src/SpineApp.tsx', import.meta.url), 'utf8');

test('consent email normalization accepts an address without OAuth identity', () => {
  assert.equal(normalizeConsentEmail('  Person+spine@Example.COM  '), 'person+spine@example.com');
  assert.equal(normalizeConsentEmail(''), null);
  assert.equal(normalizeConsentEmail('not-an-email'), null);
  assert.equal(normalizeConsentEmail('a'.repeat(250) + '@example.com'), null);
  assert.equal(normalizeConsentEmail('bad\n@example.com'), null);
});

test('consent endpoint accepts the user-supplied email and does not require Google OAuth', () => {
  assert.match(source, /normalizeConsentEmail\(body\.email\)/);
  assert.match(source, /body\.email/);
  assert.doesNotMatch(source, /www\.googleapis\.com\/oauth2\/v3\/userinfo/);
  assert.doesNotMatch(source, /VERIFIED_GOOGLE_EMAIL_REQUIRED|GOOGLE_TOKEN_REJECTED/);
  assert.doesNotMatch(source, /const accessToken\s*=/);
});

test('consent registration remains disabled until a verification provider and crypto keys exist', () => {
  assert.match(source, /registrationReady/);
  assert.match(source, /config\.emailProviderConfigured/);
  assert.match(source, /cryptoStatus\?\.encryptionKeyConfigured === true/);
  assert.match(source, /cryptoStatus\?\.lookupKeyConfigured === true/);
  assert.doesNotMatch(source, /NOTIFICATION_DELIVERY_WORKER_IMPLEMENTED/);
  assert.match(source, /NOTIFICATION_DELIVERY_NOT_CONFIGURED/);
});

test('consent is explicit and scoped to upload status', () => {
  assert.match(source, /body\.consent !== true/);
  assert.match(source, /body\.purpose !== "upload_status"/);
  assert.match(source, /p_consent_purpose: "upload_status"/);
  assert.match(source, /p_consented_at/);
});

test('email is encrypted and indexed with a keyed HMAC, never stored in plaintext', () => {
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

test('provider failure revokes the pending contact and endpoint responses are not cacheable', () => {
  assert.match(source, /revoke_notification_contact/);
  assert.match(source, /RESEND_API_KEY/);
  assert.match(source, /Cache-Control/);
  assert.match(source, /no-store/);
  assert.doesNotMatch(source, /console\.log\([^)]*(?:token|email|key)/i);
});

test('upload email consent is available without Google sign-in', () => {
  const start = app.indexOf('{notificationConsentAvailable && (');
  assert.ok(start >= 0, 'notification consent UI should be present when registration can be completed');
  const end = app.indexOf("</div>", start) + "</div>".length;
  const section = app.slice(start, end);
  assert.match(section, /type="email"/);
  assert.match(section, /notificationEmail/);
  assert.doesNotMatch(section, /googleUser|googleIdToken/);
});

test('successful upload sends explicit consent and typed email without an OAuth bearer token', () => {
  const start = app.indexOf('} else if (notificationConsent && notificationEmail.trim()) {');
  assert.ok(start >= 0, 'email registration should run after a successful upload');
  const section = app.slice(start, start + 1800);
  assert.match(section, /consent: true/);
  assert.match(section, /purpose: "upload_status"/);
  assert.match(section, /email: notificationEmail\.trim\(\)/);
  assert.equal(section.includes('Authorization:'), false);
});
