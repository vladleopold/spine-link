import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const migration = fs.readFileSync(
  new URL('../supabase/migrations/20261129220000_notification_consent_verification_rate_limit.sql', import.meta.url),
  'utf8',
);
const endpoint = fs.readFileSync(
  new URL('../supabase/functions/notification-consent/index.ts', import.meta.url),
  'utf8',
);

test('verification rate limits are keyed by email HMAC, not plaintext email or IP', () => {
  assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.notification_verification_limits/);
  assert.match(migration, /email_lookup_hmac text PRIMARY KEY/);
  assert.doesNotMatch(migration, /email_address|ip_address|user_agent|browser_fingerprint/i);
});

test('verification delivery is limited to one email per minute and three per hour', () => {
  assert.match(migration, /interval '1 minute'/i);
  assert.match(migration, /interval '1 hour'/i);
  assert.match(migration, /send_count\s*<\s*3/i);
  assert.match(migration, /notification-verification-limits-cleanup/);
  assert.match(migration, /SELECT cron\.schedule/);
  assert.match(migration, /WHERE NOT EXISTS/);
  assert.match(migration, /interval '24 hours'/i);
  assert.match(migration, /RETURNING email_lookup_hmac INTO rate_limit_key/);
  assert.match(migration, /IF rate_limit_key IS NULL THEN\s+RETURN NULL/s);
});

test('rate-limit state is only writable by service_role', () => {
  assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
  assert.match(migration, /REVOKE ALL ON public\.notification_verification_limits\s+FROM PUBLIC, anon, authenticated/i);
  assert.match(migration, /GRANT SELECT, INSERT, UPDATE ON public\.notification_verification_limits\s+TO service_role/i);
});

test('consent endpoint returns HTTP 429 when the database declines a repeat verification', () => {
  assert.match(endpoint, /registered === null/);
  assert.match(endpoint, /VERIFICATION_RATE_LIMITED/);
  assert.match(endpoint, /}, 429, corsOrigin/);
});
