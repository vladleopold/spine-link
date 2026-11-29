import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const migration = fs.readFileSync(
  new URL('../supabase/migrations/20261129142000_notification_vapid_keys.sql', import.meta.url),
  'utf8',
);

test('VAPID public and private keys are stored in Vault with strict formats', () => {
  assert.match(migration, /p_vapid_public_key !~ '\^\[A-Za-z0-9_-\]\{87\}\$'/);
  assert.match(migration, /p_vapid_private_key !~ '\^\[A-Za-z0-9_-\]\{43\}\$'/);
  assert.match(migration, /vault\.create_secret/);
  assert.match(migration, /notification_vapid_public_key/);
  assert.match(migration, /notification_vapid_private_key/);
});

test('VAPID key storage is idempotent and refuses an incomplete pair', () => {
  assert.match(migration, /public_exists AND private_exists[\s\S]*created', false/i);
  assert.match(migration, /public_exists OR private_exists[\s\S]*refusing implicit rotation/i);
  assert.match(migration, /pg_advisory_xact_lock/i);
});

test('only service_role may create VAPID keys or retrieve the public key through SQL', () => {
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.store_notification_vapid_keys\(text, text\)\s+FROM PUBLIC, anon, authenticated/i);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.store_notification_vapid_keys\(text, text\)\s+TO service_role/i);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.get_notification_vapid_public_key\(\)\s+FROM PUBLIC, anon, authenticated/i);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.get_notification_vapid_public_key\(\)\s+TO service_role/i);
});

test('public-key retrieval never selects the private VAPID value', () => {
  const source = migration.slice(migration.indexOf('CREATE OR REPLACE FUNCTION public.get_notification_vapid_public_key'));
  assert.match(source, /WHERE name = 'notification_vapid_public_key'/);
  assert.doesNotMatch(source, /notification_vapid_private_key/);
});
