import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(
  new URL('../supabase/functions/notification-vapid-public/index.ts', import.meta.url),
  'utf8',
);

test('public VAPID endpoint is read-only and calls the restricted public-key RPC', () => {
  assert.match(source, /request\.method !== "GET"/);
  assert.match(source, /get_notification_vapid_public_key/);
  assert.match(source, /publicKey/);
  assert.doesNotMatch(source, /notification_vapid_private_key|privateKey/);
  assert.doesNotMatch(source, /store_notification_vapid_keys|claim_notification_outbox/);
});

test('public VAPID endpoint allows only the canonical Spine-Link origin', () => {
  assert.match(source, /https:\/\/spine-link\.vercel\.app/);
  assert.match(source, /ORIGIN_NOT_ALLOWED/);
  assert.match(source, /Access-Control-Allow-Origin/);
  assert.match(source, /Access-Control-Allow-Methods/);
});

test('public VAPID response is non-cacheable and validates key format', () => {
  assert.match(source, /Cache-Control": "no-store"/);
  assert.match(source, /\^\[A-Za-z0-9_-\]\{87\}\$/);
});
