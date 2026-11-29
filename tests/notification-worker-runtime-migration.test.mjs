import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const migration = fs.readFileSync(
  new URL('../supabase/migrations/20261129124922_notification_worker_runtime.sql', import.meta.url),
  'utf8',
);

test('notification runtime enables Supabase cron and pg_net without pinning extension versions', () => {
  assert.match(migration, /CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog/i);
  assert.match(migration, /CREATE EXTENSION IF NOT EXISTS pg_net\s*;/i);
  assert.doesNotMatch(migration, /CREATE EXTENSION[^;]+VERSION\s+/i);
});

test('notification runtime grants the documented cron schema privileges', () => {
  assert.match(migration, /GRANT USAGE ON SCHEMA cron TO postgres/i);
  assert.match(migration, /GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA cron TO postgres/i);
});

test('runtime migration does not activate a job before the delivery worker is ready', () => {
  assert.match(migration, /No worker is scheduled until/i);
  assert.doesNotMatch(migration, /cron\.schedule\s*\(/i);
});
