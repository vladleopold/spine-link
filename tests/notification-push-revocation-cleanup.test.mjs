import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const migrationDir = new URL('../supabase/migrations/', import.meta.url);

function readCleanupMigration() {
  const name = fs.readdirSync(migrationDir)
    .find((file) => /^\d+_notification_push_revocation_cleanup\.sql$/.test(file));
  assert.ok(name, 'a versioned Push revocation cleanup migration must exist');
  return fs.readFileSync(new URL(name, migrationDir), 'utf8');
}

test('individual Push unsubscribe purges the encrypted endpoint and cancels pending receipts', () => {
  const migration = readCleanupMigration();
  const start = migration.indexOf('CREATE OR REPLACE FUNCTION public.revoke_notification_push_subscriptions');
  const end = migration.indexOf('CREATE OR REPLACE FUNCTION', start + 1);
  assert.ok(start >= 0 && end > start, 'individual unsubscribe RPC must be replaced');
  const fn = migration.slice(start, end);
  assert.match(fn, /subscription_ciphertext = ''::bytea/i);
  assert.match(fn, /SET status = 'dead'/i);
  assert.match(fn, /delivery\.subscription_id = ANY\(v_subscription_ids\)/i);
  assert.match(fn, /revoked_at = coalesce\((?:subscription\.)?revoked_at, now\(\)\)/i);
});

test('recovery-key bulk revoke also purges previously revoked endpoint ciphertext', () => {
  const migration = readCleanupMigration();
  const start = migration.indexOf('CREATE OR REPLACE FUNCTION public.revoke_notification_push_uploads');
  assert.ok(start >= 0, 'bulk recovery-key revoke RPC must be replaced');
  const fn = migration.slice(start);
  assert.match(fn, /subscription_ciphertext = ''::bytea/i);
  assert.match(fn, /SET status = 'dead'/i);
  assert.match(fn, /delivery\.subscription_id = ANY\(v_subscription_ids\)/i);
  assert.match(fn, /WHERE subscription\.id = ANY\(v_subscription_ids\)/i);
});

test('both unsubscribe RPCs remain restricted to service_role', () => {
  const migration = readCleanupMigration();
  assert.match(
    migration,
    /REVOKE ALL ON FUNCTION public\.revoke_notification_push_subscriptions\(text\[\], text\)\s+FROM PUBLIC, anon, authenticated/i,
  );
  assert.match(
    migration,
    /GRANT EXECUTE ON FUNCTION public\.revoke_notification_push_subscriptions\(text\[\], text\)\s+TO service_role/i,
  );
  assert.match(
    migration,
    /REVOKE ALL ON FUNCTION public\.revoke_notification_push_uploads\(text\[\]\)\s+FROM PUBLIC, anon, authenticated/i,
  );
  assert.match(
    migration,
    /GRANT EXECUTE ON FUNCTION public\.revoke_notification_push_uploads\(text\[\]\)\s+TO service_role/i,
  );
});


test('email delivery receipts remain explicitly inaccessible to browser roles', () => {
  const migration = readCleanupMigration();
  assert.match(
    migration,
    /REVOKE ALL ON TABLE public\.notification_email_deliveries\s+FROM PUBLIC, anon, authenticated/i,
  );
  assert.match(
    migration,
    /CREATE POLICY notification_email_deliveries_deny_browser[\s\S]*AS RESTRICTIVE[\s\S]*FOR ALL[\s\S]*TO anon, authenticated[\s\S]*USING \(false\)[\s\S]*WITH CHECK \(false\)/i,
  );
});


test('worker revalidates Push consent immediately before provider delivery', () => {
  const migrationName = fs.readdirSync(migrationDir)
    .find((file) => /^\d+_notification_push_preflight_guard\.sql$/.test(file));
  assert.ok(migrationName, 'a Push preflight guard migration must exist');
  const migration = fs.readFileSync(new URL(migrationName, migrationDir), 'utf8');
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.notification_push_subscription_is_eligible/i);
  assert.match(migration, /subscription\.revoked_at IS NULL/i);
  assert.match(migration, /subscription\.subscription_ciphertext <> ''::bytea/i);
  assert.match(migration, /subscription\.consent_purpose IN \(v_consent_purpose, 'all_updates'\)/i);
  assert.match(migration, /WHEN v_event_type = 'recovery_available' THEN 'recovery'/i);
  assert.match(migration, /delivery\.status = 'pending'/i);
  assert.match(migration, /SET status = 'dead'/i);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.notification_push_subscription_is_eligible\(uuid, uuid, uuid\)\s+TO service_role/i);

  const worker = fs.readFileSync(new URL('../supabase/functions/notification-push-worker/index.ts', import.meta.url), 'utf8');
  const guard = worker.indexOf('"notification_push_subscription_is_eligible"');
  const send = worker.indexOf('webPush.sendNotification');
  assert.ok(guard >= 0 && send > guard, 'the consent guard must run before the external Push send');
  assert.match(worker.slice(guard, send), /p_subscription_id: delivery\.subscription_id/);
  assert.match(worker.slice(guard, send), /if \(eligible !== true\)/);
});
