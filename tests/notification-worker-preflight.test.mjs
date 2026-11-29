import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const migration = fs.readFileSync(
  new URL('../supabase/migrations/20261129132200_notification_worker_auth.sql', import.meta.url),
  'utf8',
);
const worker = fs.readFileSync(
  new URL('../supabase/functions/notification-worker-preflight/index.ts', import.meta.url),
  'utf8',
);

test('worker bearer token is generated once in Vault and never emitted by SQL', () => {
  assert.match(migration, /vault\.secrets\s+WHERE name = 'notification_worker_token'/i);
  assert.match(migration, /extensions\.gen_random_bytes\(32\)/i);
  assert.match(migration, /vault\.create_secret/i);
  assert.doesNotMatch(migration, /RAISE NOTICE|RETURNING\s+decrypted_secret/i);
});

test('only service_role can verify the worker token', () => {
  assert.match(migration, /SECURITY DEFINER/i);
  assert.match(migration, /SET search_path = pg_catalog, vault/i);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.verify_notification_worker_token\(text\)\s+FROM PUBLIC, anon, authenticated/i);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.verify_notification_worker_token\(text\)\s+TO service_role/i);
});

test('worker authenticates a Vault token before reporting provider configuration', () => {
  assert.match(worker, /x-notification-worker-token/);
  assert.match(worker, /verify_notification_worker_token/);
  assert.match(worker, /SUPABASE_SECRET_KEYS/);
  assert.match(worker, /apikey:\s*serverKey\.key/);
  assert.match(worker, /if\s*\(serverKey\.legacyJwt\)[\s\S]*authHeaders\.Authorization\s*=\s*"Bearer "\s*\+\s*serverKey\.key/i);
});

test('preflight exposes presence booleans only and never reads outbox rows', () => {
  assert.match(worker, /emailProviderConfigured/);
  assert.match(worker, /webPushKeysConfigured/);
  assert.match(worker, /pushWorkerImplemented:\s*true/);\n  assert.match(worker, /emailWorkerImplemented:\s*false/);
  assert.match(worker, /webPushReady/);\n  assert.match(worker, /ready:\s*webPushReady/);
  assert.doesNotMatch(worker, /claim_notification_outbox/);
  assert.doesNotMatch(worker, /net\.http_post/);
  assert.doesNotMatch(worker, /JSON\.stringify\([^)]*(?:resendKey|encryptionKey|vapidPrivateKey)/i);
});

test('email and web push require Vault encryption and provider configuration', () => {
  assert.match(worker, /notification_worker_crypto_status/);
  assert.match(worker, /resendKey && fromAddress && encryptionConfigured/);
  assert.match(worker, /vapidPublicConfigured && vapidPrivateConfigured && vapidSubject && encryptionConfigured/);
});
