import test from 'node:test';
import assert from 'node:assert/strict';
import { buildResendRequest } from '../supabase/functions/notification-push-worker/resend-request.mjs';
import fs from 'node:fs';

const worker = fs.readFileSync(
  new URL('../supabase/functions/notification-push-worker/index.ts', import.meta.url),
  'utf8',
);
const resendRequest = fs.readFileSync(
  new URL('../supabase/functions/notification-push-worker/resend-request.mjs', import.meta.url),
  'utf8',
);
const resendRequest = fs.readFileSync(
  new URL('../supabase/functions/notification-push-worker/resend-request.mjs', import.meta.url),
  'utf8',
);
const migration = fs.readFileSync(
  new URL('../supabase/migrations/20261129151420_notification_email_delivery_worker.sql', import.meta.url),
  'utf8',
);
const consent = fs.readFileSync(
  new URL('../supabase/functions/notification-consent/index.ts', import.meta.url),
  'utf8',
);

test('email delivery receipts are unique per outbox event and verified contact', () => {
  assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.notification_email_deliveries/);
  assert.match(migration, /UNIQUE \(outbox_id, contact_id\)/);
  assert.match(migration, /status IN \('pending', 'sent', 'dead'\)/);
});

test('email recipient preparation requires a live lease, verified contact and matching consent purpose', () => {
  assert.match(migration, /prepare_notification_email_deliveries/);
  assert.match(migration, /item\.status = 'processing'/);
  assert.match(migration, /item\.lease_token = p_lease_token/);
  assert.match(migration, /contact\.status = 'verified'/);
  assert.match(migration, /contact\.revoked_at IS NULL/);
  assert.match(migration, /WHEN v_event_type = 'recovery_available' THEN 'recovery'/);
});

test('email delivery result recording is lease-bound and idempotent', () => {
  assert.match(migration, /record_notification_email_result/);
  assert.match(migration, /delivery\.status = 'pending'/);
  assert.match(migration, /ON CONFLICT ON CONSTRAINT notification_email_deliveries_outbox_id_contact_id_key/);
  assert.match(migration, /TO service_role/);
});

test('email AES-GCM key is independently generated and isolated from Web Push encryption', () => {
  assert.match(migration, /notification_email_encryption_key/);
  assert.match(migration, /extensions\.gen_random_bytes\(32\)/);
  assert.match(migration, /notification_consent_crypto_material/);
  assert.match(migration, /notification_email_crypto_status/);
  assert.match(worker, /notification_consent_crypto_material/);
});

test('outbox cannot be marked sent while any push or email receipt remains pending', () => {
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.finish_notification_delivery/);
  assert.match(migration, /notification_push_deliveries[\s\S]*status = 'pending'/);
  assert.match(migration, /notification_email_deliveries[\s\S]*status = 'pending'/);
  assert.match(migration, /cannot finalize outbox while recipient deliveries remain pending/);
});

test('worker sends email with stable provider idempotency key and decrypts only in memory', () => {
  assert.match(worker, /notification_consent_crypto_material/);
  assert.match(worker, /AES-GCM/);
  assert.match(resendRequest, /api\.resend\.com\/emails/);
  assert.match(resendRequest, /Idempotency-Key/);
  assert.match(worker, /record_notification_email_result/);
  assert.doesNotMatch(worker, /console\.(log|error)/);
});

test('push and email recipients share one outbox lease; no channel short-circuits the other', () => {
  assert.match(worker, /prepare_notification_push_deliveries/);
  assert.match(worker, /prepare_notification_email_deliveries/);
  assert.doesNotMatch(worker, /deliveries\.length === 0\)[\s\S]{0,220}skip_notification_push_delivery/);
  assert.match(worker, /hasRecipients/);
  assert.match(worker, /skip_notification_push_delivery/);
});

test('email delivery can proceed when Web Push VAPID credentials are absent', () => {
  assert.match(worker, /vapid: VapidCredentials \| null/);
  assert.match(worker, /if \(!vapid\)[\s\S]{0,160}pushPending\+\+/);
  assert.match(worker, /get_notification_vapid_credentials/);
  assert.match(worker, /catch \{[\s\S]{0,200}vapidRows = \[\];\s*\}/);
  assert.doesNotMatch(worker, /VAPID_CREDENTIALS_UNAVAILABLE/);
});

test('consent collection is enabled only after the combined delivery worker is implemented', () => {
  assert.match(consent, /NOTIFICATION_DELIVERY_WORKER_IMPLEMENTED = true/);
  assert.match(consent, /notification_worker_runtime_status/);
  assert.match(consent, /workerScheduled/);
});

test('email consent is revalidated after decrypt and immediately before Resend dispatch', () => {
  const firstGuard = worker.indexOf('"notification_email_contact_is_eligible"');
  const decrypt = worker.indexOf('await decryptEmail(delivery.email_ciphertext, encryptionKey)');
  const secondGuard = worker.indexOf('"notification_email_contact_is_eligible"', firstGuard + 1);
  const send = worker.indexOf('buildResendRequest({', decrypt);
  assert.ok(firstGuard >= 0, 'initial email consent check must exist');
  assert.ok(decrypt > firstGuard, 'email address is decrypted only after initial consent check');
  assert.ok(secondGuard > decrypt, 'consent must be checked again after decryption');
  assert.ok(send > secondGuard, 'Resend must not be called before the final consent check');
  assert.match(worker.slice(secondGuard, send), /p_contact_id: delivery\.contact_id/);
  assert.match(worker.slice(secondGuard, send), /if \((?:still)?Eligible !== true\)/);
});


test('Resend retries reuse one receipt-scoped key and stay inside the provider 24-hour deduplication window', () => {
  const idempotencyHeader = resendRequest.match(/"Idempotency-Key":\s*"spine-link-outbox-"\s*\+\s*deliveryId/);
  assert.ok(idempotencyHeader, 'provider key must be deterministic and unique to the durable email receipt');
  assert.doesNotMatch(resendRequest.slice(resendRequest.indexOf('"Idempotency-Key"'), resendRequest.indexOf('"Idempotency-Key"') + 180), /randomUUID|Date\.now|crypto\.random/);
  assert.match(resendRequest, /"Idempotency-Key":\s*"spine-link-outbox-"\s*\+\s*deliveryId/);

  const retryPolicy = migration.match(/attempt_count\s*>=\s*(\d+)[\s\S]{0,260}make_interval\(secs\s*=>\s*least\((\d+),\s*\(30\s*\*\s*power\(2,\s*least\(attempt_count,\s*(\d+)\)\)\)::integer\)\)/);
  assert.ok(retryPolicy, 'email retry policy must retain its bounded exponential backoff and terminal attempt limit');
  const maxAttempts = Number(retryPolicy[1]);
  const maxBackoff = Number(retryPolicy[2]);
  const exponentCap = Number(retryPolicy[3]);
  const worstCaseDelaySeconds = Array.from({ length: maxAttempts }, (_, attempt) =>
    Math.min(maxBackoff, 30 * 2 ** Math.min(attempt, exponentCap))
  ).reduce((total, delay) => total + delay, 0);
  assert.ok(worstCaseDelaySeconds < 24 * 60 * 60,
    'all scheduled retries must fit inside Resend idempotency retention');
});


// Fault-injection regression: provider acceptance succeeds even when the client loses the response.
test('lost Resend response followed by retry reuses identical key and payload without a second acceptance', async () => {
  const input = {
    apiKey: 're_test_only',
    deliveryId: '8d5aab6c-4a2f-4d8e-9c16-2f1dbbd3b7a1',
    from: 'Spine-Link <notifications@example.test>',
    recipient: 'recipient@example.test',
    subject: 'Your upload is ready',
    text: 'Your uploaded project is ready.',
  };
  const first = buildResendRequest(input);
  const second = buildResendRequest(input);

  assert.equal(first.url, 'https://api.resend.com/emails');
  assert.equal(first.init.method, 'POST');
  assert.equal(first.init.headers['Idempotency-Key'], second.init.headers['Idempotency-Key']);
  assert.equal(first.init.body, second.init.body);
  assert.equal(first.init.headers.Authorization, second.init.headers.Authorization);

  const acceptedByKey = new Map();
  let acceptedCount = 0;
  let requestCount = 0;
  async function mockResend(request) {
    requestCount++;
    const key = request.init.headers['Idempotency-Key'];
    const body = request.init.body;
    const existing = acceptedByKey.get(key);
    if (existing) {
      assert.equal(existing.body, body, 'same key must never be reused with a different payload');
      return { id: existing.id };
    }
    const id = 'email_mock_001';
    acceptedByKey.set(key, { id, body });
    acceptedCount++;
    throw new Error('simulated_response_lost_after_provider_acceptance');
  }

  await assert.rejects(() => mockResend(first), /simulated_response_lost/);
  const retryResult = await mockResend(second);

  assert.equal(requestCount, 2, 'worker made the initial request and one retry');
  assert.equal(acceptedCount, 1, 'provider accepted only one email for the idempotency key');
  assert.equal(retryResult.id, 'email_mock_001', 'retry resolves to the original provider message');
});
