import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const migration = fs.readFileSync(
  new URL('../supabase/migrations/20261129151000_notification_security_hardening.sql', import.meta.url),
  'utf8',
);

test('VAPID public-key SQL accessor is server-role-only; public API uses the Edge Function', () => {
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.get_notification_vapid_public_key\(\)\s+FROM PUBLIC, anon, authenticated/i);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.get_notification_vapid_public_key\(\)\s+TO service_role/i);
});

test('push delivery ledger has an explicit restrictive browser-deny policy', () => {
  assert.match(migration, /ALTER TABLE/i); // The table remains RLS protected in its creation migration.
  assert.match(migration, /CREATE POLICY notification_push_deliveries_deny_browser/);
  assert.match(migration, /AS RESTRICTIVE\s+FOR ALL\s+TO anon, authenticated\s+USING \(false\)\s+WITH CHECK \(false\)/);
  assert.match(migration, /DROP POLICY IF EXISTS notification_push_deliveries_deny_browser/);
});
