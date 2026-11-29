import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(
  new URL('../supabase/functions/notification-push-config/index.ts', import.meta.url),
  'utf8',
);

test('public push config only reads and returns the public VAPID key', () => {
  assert.match(source, /get_notification_crypto_status/);
  assert.match(source, /vapidPublicKey/);
  assert.doesNotMatch(source, /vapidPrivateKey|notification_vapid_private_key/);
});

test('push config applies the canonical app origin and does not accept cross-origin requests', () => {
  assert.match(source, /https:\/\/spine-link\.vercel\.app/);
  assert.match(source, /ORIGIN_NOT_ALLOWED/);
  assert.match(source, /Access-Control-Allow-Origin/);
});

test('push configuration endpoint is read-only and cache disabled', () => {
  assert.match(source, /request\.method !== "GET"/);
  assert.match(source, /Cache-Control": "no-store"/);
  assert.doesNotMatch(source, /store_notification_crypto_keys|claim_notification_outbox|net\.http_post/);
});
