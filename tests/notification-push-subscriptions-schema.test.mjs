import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const baseMigration = fs.readFileSync(
  new URL('../supabase/migrations/20261129143000_notification_push_subscriptions.sql', import.meta.url),
  'utf8',
);
const deliveryMigration = fs.readFileSync(
  new URL('../supabase/migrations/20261129145000_notification_push_delivery_worker.sql', import.meta.url),
  'utf8',
);
const migration = baseMigration + '\n' + deliveryMigration;

test('push subscriptions can belong directly to an upload with explicit consent metadata', () => {
  assert.match(migration, /ADD COLUMN IF NOT EXISTS upload_id text/);
  assert.match(migration, /ALTER COLUMN contact_id DROP NOT NULL[\s\S]*ALTER COLUMN upload_id SET NOT NULL[\s\S]*ALTER COLUMN consent_purpose SET NOT NULL[\s\S]*ALTER COLUMN consented_at SET NOT NULL/);
  assert.match(migration, /consent_purpose/);
  assert.match(migration, /consented_at timestamptz/);
  assert.match(migration, /notification_push_upload_endpoint_active_idx/);
});

test('push subscription registration validates endpoint, keys, purpose and upload scope', () => {
  assert.match(migration, /cardinality\(p_upload_ids\) < 1[\s\S]*cardinality\(p_upload_ids\) > 100/);
  assert.match(migration, /p_consent_purpose NOT IN \('upload_status', 'recovery', 'all_updates'\)/);
  assert.match(migration, /endpoint_value !~ '\^https:\/\//);
  assert.match(migration, /p256dh_value !~/);
  assert.match(migration, /octet_length\(p_subscription::text\) > 8192/);
  assert.match(migration, /p256dh_value IS NULL[\s\S]*p256dh_value !~/);
  assert.match(migration, /auth_value IS NULL[\s\S]*auth_value !~/);
  assert.match(migration, /p_consent_purpose IS NULL[\s\S]*p_consent_purpose NOT IN/);
});

test('push endpoint is HMAC-indexed and encrypted with Vault-managed key material', () => {
  assert.match(migration, /vault\.decrypted_secrets[\s\S]*notification_encryption_key/);
  assert.match(migration, /vault\.decrypted_secrets[\s\S]*notification_lookup_hmac_key/);
  assert.match(migration, /extensions\.hmac/);
  assert.match(migration, /extensions\.pgp_sym_encrypt/);
  const insertStart = migration.indexOf('INSERT INTO public.notification_push_subscriptions');
  const insertEnd = migration.indexOf('ON CONFLICT', insertStart);
  const insertBlock = migration.slice(insertStart, insertEnd);
  assert.ok(insertStart >= 0 && insertEnd > insertStart);
  assert.match(insertBlock, /endpoint_digest/);
  assert.doesNotMatch(insertBlock, /endpoint_value/);
});

test('registration is idempotent per upload and endpoint, without rotating revoked rows', () => {
  assert.match(migration, /ON CONFLICT \(upload_id, endpoint_hash\)[\s\S]*WHERE revoked_at IS NULL AND upload_id IS NOT NULL/);
  assert.match(migration, /DO UPDATE SET[\s\S]*consented_at = EXCLUDED\.consented_at/);
});

test('revocation HMAC-matches the endpoint and only touches the supplied uploads', () => {
  assert.match(migration, /revoke_notification_push_subscriptions/);
  assert.match(migration, /endpoint_hash = endpoint_digest/);
  assert.match(migration, /upload_id = ANY\(p_upload_ids\)/);
});

test('only the public VAPID key is anonymously readable', () => {
  assert.match(migration, /get_notification_vapid_public_key\(\)[\s\S]*notification_vapid_public_key/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.get_notification_vapid_public_key\(\)\s+TO anon, authenticated/);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.register_notification_push_subscriptions\(text\[\], jsonb, text\)[\s\S]*FROM PUBLIC, anon, authenticated/);
});
