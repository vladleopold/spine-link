import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const migration = fs.readFileSync(
  new URL('../supabase/migrations/20261129200000_notification_vapid_public_key.sql', import.meta.url),
  'utf8',
);

test('public VAPID key accessor reads only the public Vault secret', () => {
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.get_notification_vapid_public_key\(\)/i);
  assert.match(migration, /WHERE name = 'notification_vapid_public_key'/i);
  assert.doesNotMatch(migration, /notification_vapid_private_key/i);
});

test('public-key SQL accessor remains service-role-only', () => {
  assert.match(migration, /SECURITY DEFINER/i);
  assert.match(migration, /SET search_path = pg_catalog, vault/i);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.get_notification_vapid_public_key\(\)\s+FROM PUBLIC, anon, authenticated/i);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.get_notification_vapid_public_key\(\)\s+TO service_role/i);
});
