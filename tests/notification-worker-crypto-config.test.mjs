import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const migration = fs.readFileSync(
  new URL('../supabase/migrations/20261129141000_notification_crypto_vault.sql', import.meta.url),
  'utf8',
);
const preflight = fs.readFileSync(
  new URL('../supabase/functions/notification-worker-preflight/index.ts', import.meta.url),
  'utf8',
);

test('notification encryption and lookup HMAC keys are generated independently in Vault', () => {
  assert.equal((migration.match(/extensions\.gen_random_bytes\(32\)/g) || []).length, 2);
  assert.match(migration, /notification_encryption_key/);
  assert.match(migration, /notification_lookup_hmac_key/);
  assert.match(migration, /vault\.create_secret/);
  assert.match(migration, /IF NOT EXISTS/);
});

test('crypto status reports presence only and never returns Vault secret values', () => {
  assert.match(migration, /notification_worker_crypto_status\(\)/);
  assert.match(migration, /encryption_key_configured boolean/);
  assert.match(migration, /lookup_hmac_key_configured boolean/);
  assert.doesNotMatch(migration, /decrypted_secrets|decrypted_secret|vault\.update_secret/i);
});

test('crypto status RPC remains server-role-only', () => {
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.notification_worker_crypto_status\(\)\s+FROM PUBLIC, anon, authenticated/i);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.notification_worker_crypto_status\(\)\s+TO service_role/i);
});

test('preflight reads only boolean crypto status and does not expose key material', () => {
  assert.match(preflight, /notification_worker_crypto_status/);
  assert.match(preflight, /encryption_key_configured/);
  assert.match(preflight, /lookup_hmac_key_configured/);
  assert.doesNotMatch(preflight, /decrypted_secrets|decrypted_secret/);
});
