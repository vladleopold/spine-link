import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const migration = fs.readFileSync(new URL('../supabase/migrations/20261129104545_notification_outbox_20261129.sql', import.meta.url), 'utf8');

test('notification contact records require explicit consent and verified email before activation', () => {
  assert.match(migration, /consent_purpose\s+text\s+NOT NULL/i);
  assert.match(migration, /consented_at\s+timestamptz\s+NOT NULL/i);
  assert.match(migration, /status\s+IN\s*\('pending_verification',\s*'verified',\s*'revoked'\)/i);
  assert.match(migration, /verification_token_hash\s+bytea/i);
  assert.match(migration, /email_ciphertext\s+bytea\s+NOT NULL/i);
  assert.match(migration, /email_lookup_hmac\s+text\s+NOT NULL/i);
});

test('push subscriptions are stored encrypted and can be revoked', () => {
  assert.match(migration, /subscription_ciphertext\s+bytea\s+NOT NULL/i);
  assert.match(migration, /endpoint_hash\s+text\s+NOT NULL/i);
  assert.match(migration, /revoked_at\s+timestamptz/i);
});

test('outbox deduplicates upload events and requires a commit receipt for files_ready', () => {
  assert.match(migration, /UNIQUE\s*\(upload_id,\s*event_type\)/i);
  assert.match(migration, /event_type\s*=\s*'files_ready'/i);
  assert.match(migration, /commit_receipt\s+jsonb/i);
  assert.match(migration, /commit_sha/i);
  assert.match(migration, /index_sha/i);
});

test('outbox claim uses row locks, leases, and bounded retry exhaustion', () => {
  assert.match(migration, /FOR UPDATE SKIP LOCKED/i);
  assert.match(migration, /locked_until/i);
  assert.match(migration, /lease_token\s+uuid/i);
  assert.match(migration, /lease_token\s*=\s*gen_random_uuid\(\)/i);
  assert.match(migration, /lease_token\s*=\s*p_lease_token/i);
  assert.match(migration, /worker lease expired at retry limit/i);
  assert.match(migration, /attempt_count/i);
  assert.match(migration, /next_attempt_at/i);
});

test('all notification data is inaccessible to browser roles', () => {
  assert.match(migration, /ENABLE ROW LEVEL SECURITY/i);
  assert.match(migration, /REVOKE ALL ON TABLE public\.notification_contacts FROM anon, authenticated/i);
  assert.match(migration, /REVOKE ALL ON TABLE public\.notification_push_subscriptions FROM anon, authenticated/i);
  assert.match(migration, /REVOKE ALL ON TABLE public\.notification_outbox FROM anon, authenticated/i);
  assert.match(migration, /service_role/i);
});
