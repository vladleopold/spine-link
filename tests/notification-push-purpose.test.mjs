import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const migration = fs.readFileSync(
  new URL('../supabase/migrations/20261129145211_notification_push_all_updates.sql', import.meta.url),
  'utf8',
);

test('database accepts the all_updates consent purpose used by the anonymous push UI', () => {
  assert.match(
    migration,
    /DROP CONSTRAINT IF EXISTS notification_push_consent_purpose_check/i,
  );
  assert.match(
    migration,
    /CHECK\s*\(consent_purpose IN\s*\('upload_status',\s*'recovery',\s*'all_updates'\)\)/i,
  );
  assert.match(
    migration,
    /p_consent_purpose NOT IN\s*\('upload_status',\s*'recovery',\s*'all_updates'\)/i,
  );
});

test('push subscription registration remains service-role only after the purpose expansion', () => {
  assert.match(
    migration,
    /REVOKE ALL ON FUNCTION public\.register_notification_push_subscriptions\(text\[\], jsonb, text\)\s+FROM PUBLIC, anon, authenticated/i,
  );
  assert.match(
    migration,
    /GRANT EXECUTE ON FUNCTION public\.register_notification_push_subscriptions\(text\[\], jsonb, text\)\s+TO service_role/i,
  );
  assert.doesNotMatch(migration, /GRANT EXECUTE ON FUNCTION public\.register_notification_push_subscriptions[^;]*TO\s+(anon|authenticated)/i);
});
