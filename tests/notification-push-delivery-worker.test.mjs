import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  buildPushPayload,
  classifyWebPushFailure,
  deliverPushBatch,
} from '../supabase/functions/notification-push-worker/worker-core.mjs';

const migration = fs.readFileSync(
  new URL('../supabase/migrations/20261129220000_notification_push_delivery_worker.sql', import.meta.url),
  'utf8',
);
const scheduler = fs.readFileSync(
  new URL('../supabase/migrations/20261129221000_notification_push_worker_schedule.sql', import.meta.url),
  'utf8',
);
const worker = fs.readFileSync(
  new URL('../supabase/functions/notification-push-worker/index.ts', import.meta.url),
  'utf8',
);

test('push payload is event-specific, static, same-origin and idempotently tagged', () => {
  const payload = buildPushPayload({
    outboxId: '9b2a5e5c-0c0d-4b86-99d7-bf2a57c5a8b1',
    uploadId: 'anniu 2026/part?x=1',
    eventType: 'files_ready',
  });
  assert.equal(payload.title, 'Spine-Link upload ready');
  assert.equal(payload.body, 'Your uploaded Spine animation is ready to view.');
  assert.equal(payload.url, '/p/anniu%202026%2Fpart%3Fx%3D1');
  assert.equal(payload.tag, 'spine-link-9b2a5e5c-0c0d-4b86-99d7-bf2a57c5a8b1');
});

test('push payload only supports known outbox event types and valid identifiers', () => {
  assert.throws(() => buildPushPayload({
    outboxId: 'not-a-uuid', uploadId: 'upload-1', eventType: 'files_ready',
  }), /invalid notification payload identity/i);
  assert.throws(() => buildPushPayload({
    outboxId: '9b2a5e5c-0c0d-4b86-99d7-bf2a57c5a8b1',
    uploadId: 'upload-1', eventType: 'private_event',
  }), /unsupported notification event/i);
  assert.throws(() => buildPushPayload({
    outboxId: '9b2a5e5c-0c0d-4b86-99d7-bf2a57c5a8b1',
    uploadId: 'bad\u0000id', eventType: 'files_ready',
  }), /invalid upload id/i);
});

test('expired Web Push endpoints are permanent failures while provider outages are retryable', () => {
  assert.deepEqual(classifyWebPushFailure({ statusCode: 410 }), {
    permanent: true, errorCode: 'push_http_410',
  });
  assert.deepEqual(classifyWebPushFailure({ statusCode: 404 }), {
    permanent: true, errorCode: 'push_http_404',
  });
  assert.deepEqual(classifyWebPushFailure({ statusCode: 400 }), {
    permanent: true, errorCode: 'push_http_400',
  });
  assert.deepEqual(classifyWebPushFailure({ statusCode: 503 }), {
    permanent: false, errorCode: 'push_http_503',
  });
  assert.deepEqual(classifyWebPushFailure(new Error('network failure')), {
    permanent: false, errorCode: 'push_transport_failure',
  });
});

test('delivery marks each target independently and does not expose endpoint details in failures', async () => {
  const finished = [];
  const sent = [];
  const deliveries = [
    {
      delivery_id: 'delivery-1', lease_token: 'lease-1',
      outbox_id: '9b2a5e5c-0c0d-4b86-99d7-bf2a57c5a8b1',
      upload_id: 'upload-a', event_type: 'files_ready',
      subscription: { endpoint: 'https://push.invalid/private-token', keys: { p256dh: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', auth: 'BBBBBBBBBBBBBBBBBBBBBB' } },
    },
    {
      delivery_id: 'delivery-2', lease_token: 'lease-2',
      outbox_id: '9b2a5e5c-0c0d-4b86-99d7-bf2a57c5a8b1',
      upload_id: 'upload-a', event_type: 'files_ready',
      subscription: { endpoint: 'https://push.invalid/expired-private-token', keys: { p256dh: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', auth: 'BBBBBBBBBBBBBBBBBBBBBB' } },
    },
  ];
  const summary = await deliverPushBatch({
    deliveries,
    send: async (subscription, payload) => {
      sent.push({ endpoint: subscription.endpoint, payload });
      if (subscription.endpoint.includes('expired')) {
        const error = new Error('provider echoed ' + subscription.endpoint);
        error.statusCode = 410;
        throw error;
      }
    },
    finish: async (input) => { finished.push(input); },
  });
  assert.equal(sent.length, 2);
  assert.equal(summary.sent, 1);
  assert.equal(summary.failed, 1);
  assert.equal(summary.permanent, 1);
  assert.equal(finished[0].p_success, true);
  assert.equal(finished[1].p_success, false);
  assert.equal(finished[1].p_permanent, true);
  assert.equal(finished[1].p_error, 'push_http_410');
  assert.doesNotMatch(JSON.stringify(finished), /private-token/);
});

test('a temporary provider outage keeps the delivery retryable and never stores the provider body', async () => {
  const finished = [];
  const summary = await deliverPushBatch({
    deliveries: [{
      delivery_id: 'delivery-503', lease_token: 'lease-503',
      outbox_id: '9b2a5e5c-0c0d-4b86-99d7-bf2a57c5a8b1',
      upload_id: 'upload-a', event_type: 'files_ready',
      subscription: { endpoint: 'https://push.invalid/secret-endpoint', keys: { p256dh: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', auth: 'BBBBBBBBBBBBBBBBBBBBBB' } },
    }],
    send: async () => { const error = new Error('provider body with secret endpoint'); error.statusCode = 503; throw error; },
    finish: async (input) => { finished.push(input); },
  });
  assert.equal(summary.sent, 0);
  assert.equal(summary.failed, 1);
  assert.equal(summary.permanent, 0);
  assert.equal(finished[0].p_permanent, false);
  assert.equal(finished[0].p_error, 'push_http_503');
  assert.doesNotMatch(JSON.stringify(finished), /secret-endpoint|provider body/);
});

test('push delivery ledger is unique per outbox and subscription with independent retry leases', () => {
  assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.notification_push_deliveries/);
  assert.match(migration, /UNIQUE \(outbox_id, subscription_id\)/);
  assert.match(migration, /status IN \('pending', 'processing', 'sent', 'dead'\)/);
  assert.match(migration, /FOR UPDATE SKIP LOCKED/);
  assert.match(migration, /attempt_count < 12/);
  assert.match(migration, /locked_until/);
  assert.match(migration, /lease_token/);
});

test('push worker claims only eligible, consent-matching events and leaves verified email rows untouched', () => {
  assert.match(migration, /claim_push_notification_outbox/);
  assert.match(migration, /notification_push_subscriptions/);
  assert.match(migration, /consent_purpose = CASE/);
  assert.match(migration, /NOT EXISTS \([\s\S]*notification_contacts[\s\S]*status = 'verified'/);
  assert.match(migration, /subscription.upload_id = item.upload_id/);
});

test('subscription decryption happens only inside the service-role RPC', () => {
  assert.match(migration, /pgp_sym_decrypt/);
  assert.match(migration, /vault\.decrypted_secrets/);
  assert.match(migration, /notification_encryption_key/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.claim_notification_push_deliveries[\s\S]*TO service_role/);
  assert.match(migration, /REVOKE ALL ON TABLE public\\.notification_push_deliveries FROM PUBLIC, anon, authenticated/);
  assert.match(migration, /FROM PUBLIC, anon, authenticated/);
});

test('outbox completion rejects an expired outer lease', () => {
  const finishStart = migration.indexOf('CREATE OR REPLACE FUNCTION public.finish_push_notification_outbox');
  const finishBlock = migration.slice(finishStart);
  assert.match(finishBlock, /item\.lease_token = p_lease_token\s+AND item\.locked_until > now\(\)/);
});

test('VAPID private material and delivery state RPCs are service-role-only', () => {
  assert.match(migration, /notification_worker_vapid_material/);
  assert.match(migration, /notification_vapid_private_key/);
  assert.match(migration, /notification_vapid_public_key/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.notification_worker_vapid_material\(\)\s+TO service_role/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.finish_notification_push_delivery/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.finish_push_notification_outbox/);
});

test('cron invocation reads its bearer token from Vault and keeps the token out of cron command text', () => {
  assert.match(scheduler, /vault\.decrypted_secrets/);
  assert.match(scheduler, /notification_worker_token/);
  assert.match(scheduler, /net\.http_post/);
  assert.match(scheduler, /cron\.schedule/);
  assert.match(scheduler, /SELECT public\.invoke_notification_push_worker\(\)/);
  assert.doesNotMatch(scheduler, /x-notification-worker-token['"]\s*,\s*['"][a-f0-9]{64}/i);
  assert.match(scheduler, /REVOKE ALL ON FUNCTION public\.invoke_notification_push_worker\(\)[\s\S]*FROM PUBLIC, anon, authenticated, service_role/);
});

test('worker authenticates before claims and never logs endpoints or payload material', () => {
  const verify = worker.indexOf('verify_notification_worker_token');
  const claim = worker.indexOf('claim_push_notification_outbox');
  assert.ok(verify >= 0 && claim > verify);
  assert.match(worker, /x-notification-worker-token/);
  assert.match(worker, /npm:web-push@4\.0\.0/);
  assert.match(worker, /setVapidDetails/);
  assert.match(worker, /sendNotification/);
  assert.match(worker, /finish_notification_push_delivery/);
  assert.match(worker, /finish_push_notification_outbox/);
  assert.doesNotMatch(worker, /console\.(?:log|info|warn|error)\([^)]*(?:endpoint|subscription|privateKey)/i);
  assert.doesNotMatch(worker, /JSON\.stringify\(\{[^}]*privateKey/);
});
