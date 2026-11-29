import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const root = new URL('../', import.meta.url);
const api = fs.readFileSync(new URL('../api/github-upload.js', import.meta.url), 'utf8');
const app = fs.readFileSync(new URL('../src/SpineApp.tsx', import.meta.url), 'utf8');
const manager = fs.readFileSync(
  new URL('../supabase/functions/notification-push-subscription/index.ts', import.meta.url),
  'utf8',
);

function readRecoveryRevocationMigration() {
  const migrationDir = new URL('../supabase/migrations/', import.meta.url);
  const name = fs.readdirSync(migrationDir)
    .find((file) => /^\d+_notification_push_recovery_revocation\.sql$/.test(file));
  assert.ok(name, 'a versioned recovery-key push-revocation migration must exist');
  return fs.readFileSync(new URL(name, migrationDir), 'utf8');
}

test('bulk push revocation only updates active subscriptions in the supplied upload scope', () => {
  const migration = readRecoveryRevocationMigration();
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.revoke_notification_push_uploads\(\s*p_upload_ids text\[\]\s*\)/i);
  assert.match(migration, /UPDATE public\.notification_push_subscriptions/i);
  assert.match(migration, /upload_id = ANY\(p_upload_ids\)/i);
  assert.match(migration, /revoked_at IS NULL/i);
  assert.match(migration, /subscription_ciphertext = ''::bytea/i);
  assert.match(migration, /delivery\.status = 'dead'/i);
  assert.match(migration, /delivery\.subscription_id = ANY\(v_subscription_ids\)/i);
  assert.match(migration, /cardinality\(p_upload_ids\) < 1/i);
  assert.match(migration, /cardinality\(p_upload_ids\) > 100/i);
});

test('bulk push revocation RPC is available only to the server role', () => {
  const migration = readRecoveryRevocationMigration();
  assert.match(
    migration,
    /REVOKE ALL ON FUNCTION public\.revoke_notification_push_uploads\(text\[\]\)\s+FROM PUBLIC, anon, authenticated/i,
  );
  assert.match(
    migration,
    /GRANT EXECUTE ON FUNCTION public\.revoke_notification_push_uploads\(text\[\]\)\s+TO service_role/i,
  );
  assert.doesNotMatch(migration, /GRANT EXECUTE ON FUNCTION public\.revoke_notification_push_uploads[^;]*TO\s+(anon|authenticated)/i);
});

test('trusted Push manager supports recovery-scope revocation without an endpoint secret', () => {
  assert.match(manager, /operation !== "revoke-uploads"/);
  assert.match(manager, /rpcName = "revoke_notification_push_uploads"/);
  assert.match(manager, /p_upload_ids:\s*uploadIds/);
  assert.match(manager, /operation === "revoke-uploads"/);
});

test('Vercel revokes all owner-scoped Push records before removing the recovery hash', () => {
  const start = api.indexOf("if (action === 'revoke-anonymous-recovery-key')");
  const end = api.indexOf("if (action === 'get-index')", start);
  assert.ok(start >= 0 && end > start);
  const handler = api.slice(start, end);
  assert.match(handler, /ownerAnonId/);
  assert.match(handler, /notification-push-subscription/);
  assert.match(handler, /operation:\s*['"]revoke-uploads['"]/);
  assert.ok(
    handler.indexOf("revoke-uploads") < handler.indexOf("revokeRecoveryHashFromOwnedEntries"),
    'push revocation must complete before the recovery key is removed',
  );
  assert.match(handler, /Authorization:\s*'Bearer '\s*\+\s*token/);
});

test('recovery response type exposes the server-side Push revocation count', () => {
  const start = app.indexOf('return result as { recoverySecret?');
  const end = app.indexOf('};', start);
  assert.ok(start >= 0 && end > start);
  assert.match(app.slice(start, end), /revokedPushSubscriptions\?:\s*number/);
});

test('browser unsubscribes its current Push endpoint after server-side recovery revocation', () => {
  const start = app.indexOf('const revokeAnonymousRecoveryKey');
  const end = app.indexOf('const recoverAnonymousLibrary', start);
  assert.ok(start >= 0 && end > start);
  const handler = app.slice(start, end);
  assert.match(handler, /getRegistration\(["']\/["']\)/);
  assert.match(handler, /pushManager\.getSubscription\(\)/);
  assert.match(handler, /subscription\.unsubscribe\(\)/);
  assert.match(handler, /setIsPushConsentChecked\(false\)/);
});
