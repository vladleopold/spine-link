import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const migration = fs.readFileSync(
  new URL('../supabase/migrations/20261129134000_notification_crypto_keys.sql', import.meta.url),
  'utf8',
);

test('notification key material is validated and stored only in Vault', () => {
  assert.match(migration, /vault\.create_secret/i);
  assert.match(migration, /notification_encryption_key/);
  assert.match(migration, /notification_vapid_public_key/);
  assert.match(migration, /notification_vapid_private_key/);
  assert.match(migration, /p_encryption_key !~ '\^\[A-Za-z0-9_-\]\{43\}\$'/);
  assert.doesNotMatch(migration, /RAISE NOTICE|RETURNING\s+decrypted_secret/i);
});

test('existing complete keys are preserved and partial key sets fail closed', () => {
  assert.match(migration, /existing_count = 3[\s\S]*created', false/i);
  assert.match(migration, /existing_count <> 0[\s\S]*refusing implicit rotation/i);
  assert.match(migration, /pg_advisory_xact_lock/i);
});

test('only service_role can write or inspect notification crypto config', () => {
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.store_notification_crypto_keys\(text, text, text\)\s+FROM PUBLIC, anon, authenticated/i);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.store_notification_crypto_keys\(text, text, text\)\s+TO service_role/i);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.get_notification_crypto_status\(\)\s+FROM PUBLIC, anon, authenticated/i);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.get_notification_crypto_status\(\)\s+TO service_role/i);
});

test('status function returns only public key material and configuration booleans', () => {
  const status = migration.slice(migration.indexOf('CREATE OR REPLACE FUNCTION public.get_notification_crypto_status'));
  assert.match(status, /'encryptionConfigured'/);
  assert.match(status, /'vapidConfigured'/);
  assert.match(status, /'vapidPublicKey'/);
  assert.doesNotMatch(status, /notification_vapid_private_key'\s*,\s*\(\s*SELECT decrypted_secret/i);
});
