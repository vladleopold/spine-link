import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const migration = fs.readFileSync(
  new URL('../supabase/migrations/20261129160000_notification_consent_lifecycle.sql', import.meta.url),
  'utf8',
);

test('notification consent lifecycle indexes push subscriptions by contact', () => {
  assert.match(
    migration,
    /CREATE INDEX IF NOT EXISTS notification_push_contact_active_idx\\s+ON public\\.notification_push_subscriptions\\s*\\(contact_id\\)\\s+WHERE revoked_at IS NULL/i,
  );
});

test('contact registration accepts only encrypted data, explicit purpose and hashed verification token', () => {
  assert.match(migration, /register_notification_contact/i);
  assert.match(migration, /p_email_ciphertext\\s+bytea/i);
  assert.match(migration, /p_email_lookup_hmac\\s+text/i);
  assert.match(migration, /p_consent_purpose\\s+text/i);
  assert.match(migration, /p_consented_at\\s+timestamptz/i);
  assert.match(migration, /p_verification_token_hash\\s+bytea/i);
  assert.match(migration, /octet_length\\(p_verification_token_hash\\)\\s*<>\\s*32/i);
  assert.match(migration, /p_email_lookup_hmac\\s*!~\\s*'\\^\\[a-f0-9\\]\\{64\\}\\$'/i);
  assert.doesNotMatch(migration, /p_email\\s+text\\b/i);
});

test('verification is single-use, expiry-bound and clears stored token hash', () => {
  assert.match(migration, /verify_notification_contact/i);
  assert.match(migration, /verification_token_hash\\s*=\\s*p_verification_token_hash/i);
  assert.match(migration, /verification_expires_at\\s*>\\s*now\\(\\)/i);
  assert.match(migration, /verification_token_hash\\s*=\\s*NULL/i);
  assert.match(migration, /verified_at\\s*=\\s*now\\(\\)/i);
});

test('revocation disables contact and active push subscriptions together', () => {
  assert.match(migration, /revoke_notification_contact/i);
  assert.match(migration, /status\\s*=\\s*'revoked'/i);
  assert.match(migration, /UPDATE public\\.notification_push_subscriptions/i);
  assert.match(migration, /revoked_at\\s*=\\s*coalesce\\(revoked_at,\\s*now\\(\\)\\)/i);
});

test('all lifecycle RPCs are restricted to service_role', () => {
  for (const signature of [
    'register_notification_contact',
    'verify_notification_contact',
    'revoke_notification_contact',
  ]) {
    const escaped = signature.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&');
    assert.match(migration, new RegExp('REVOKE ALL ON FUNCTION public\\\\.' + escaped, 'i'));
    assert.match(migration, new RegExp('GRANT EXECUTE ON FUNCTION public\\\\.' + escaped + '[\\\\s\\\\S]*?TO service_role', 'i'));
  }
  assert.match(migration, /FROM PUBLIC, anon, authenticated/i);
});
