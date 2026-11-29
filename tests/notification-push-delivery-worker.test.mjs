import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const migration = fs.readFileSync(
  new URL('../supabase/migrations/20261129145000_notification_push_delivery_worker.sql', import.meta.url),
  'utf8',
);
const worker = fs.readFileSync(
  new URL('../supabase/functions/notification-push-worker/index.ts', import.meta.url),
  'utf8',
);

test('push delivery receipts are idempotent per outbox event and subscription', () => {
  assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.notification_push_deliveries/);
  assert.match(migration, /UNIQUE \(outbox_id, subscription_id\)/);
  assert.match(migration, /REFERENCES public\.notification_outbox\(id\) ON DELETE CASCADE/);
  assert.match(migration, /REFERENCES public\.notification_push_subscriptions\(id\) ON DELETE CASCADE/);
});

test('delivery context checks the live outbox lease and filters by explicit consent purpose', () => {
  assert.match(migration, /prepare_notification_push_deliveries/);
  assert.match(migration, /status = 'processing'[\s\S]*lease_token = p_lease_token/);
  assert.match(migration, /WHEN v_event_type = 'recovery_available' THEN 'recovery'/);
  assert.match(migration, /ELSE 'upload_status'/);
  assert.match(migration, /subscription\.consent_purpose IN \(v_consent_purpose, 'all_updates'\)/);
  assert.match(migration, /pgp_sym_decrypt/);
});

test('push-only outbox claim leaves verified email recipients for an email-aware worker', () => {
  assert.match(migration, /claim_push_notification_outbox/);
  assert.match(migration, /contact\.status = 'verified'/);
  assert.match(migration, /contact\.consent_purpose = CASE/);
  assert.match(migration, /WHEN item\.event_type = 'recovery_available' THEN 'recovery'/);
  assert.match(worker, /"claim_push_notification_outbox"/);
  assert.doesNotMatch(worker, /"claim_notification_outbox"/);
});

test('retry backoff rotates pending recipients so batches larger than twenty do not starve', () => {
  assert.match(migration, /next_attempt_at timestamptz NOT NULL DEFAULT now\(\)/);
  assert.match(migration, /delivery\.next_attempt_at <= now\(\)/);
  assert.match(migration, /THEN 'retry_wait'/);
  assert.match(migration, /next_attempt_at = CASE[\s\S]*p_permanent[\s\S]*make_interval/);
  assert.match(worker, /MAX_RECIPIENTS_PER_ITEM = 20/);
  assert.match(worker, /delivery\.status !== "pending"/);
});

test('only service_role can read encrypted recipient data and VAPID credentials', () => {
  assert.match(migration, /get_notification_vapid_credentials/);
  assert.match(migration, /notification_vapid_private_key/);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.prepare_notification_push_deliveries/);
  assert.match(migration, /TO service_role/);
  assert.match(migration, /ALTER TABLE public\.notification_push_deliveries ENABLE ROW LEVEL SECURITY/);
});

test('empty-consent events are explicitly skipped instead of reported as delivered', () => {
  assert.match(migration, /'skipped'/);
  assert.match(migration, /skip_notification_push_delivery/);
  assert.match(migration, /skipped_outbox_has_timestamp/);
});

test('worker requires the independent Vault worker token before claiming work', () => {
  assert.match(worker, /x-notification-worker-token/);
  assert.match(worker, /verify_notification_worker_token/);
  assert.match(worker, /claim_notification_outbox/);
  assert.match(worker, /options\.dryRun === true/);
  assert.match(worker, /vapidConfigured: true/);
  assert.ok(worker.indexOf("options.dryRun === true") < worker.indexOf('"claim_notification_outbox"'));
});

test('worker uses pinned Web Push implementation and sends privacy-safe payloads', () => {
  assert.match(worker, /npm:web-push@3\.6\.7/);
  assert.match(worker, /sendNotification/);
  assert.match(worker, /const MAX_OUTBOX_ITEMS = 1/);
  assert.match(worker, /const MAX_RECIPIENTS_PER_ITEM = 20/);
  assert.match(worker, /const LEASE_SECONDS = 300/);
  assert.match(worker, /timeout: 5000/);
  assert.match(worker, /Your upload was received/);
  assert.match(worker, /Your uploaded project is ready/);
  assert.match(worker, /recovery information is available/);
  assert.doesNotMatch(worker, /console\.(log|error)/);
});

test('worker skips completed receipts and retries only transient push failures', () => {
  assert.match(worker, /delivery\.status === "sent"/);
  assert.match(worker, /delivery\.status === "dead"/);
  assert.match(worker, /statusCode === 404 \|\| statusCode === 410/);
  assert.match(worker, /record_notification_push_result/);
  assert.match(worker, /finish_notification_delivery/);
  assert.match(worker, /skip_notification_push_delivery/);
});
