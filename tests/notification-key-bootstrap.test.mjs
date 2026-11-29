import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { createVapidKeyPair } from '../supabase/functions/notification-key-bootstrap/crypto.js';

test('VAPID public key uses the uncompressed P-256 point format', async () => {
  const pair = await createVapidKeyPair(webcrypto);
  assert.match(pair.vapidPublicKey, /^[A-Za-z0-9_-]{87}$/);
  const publicBytes = Buffer.from(pair.vapidPublicKey, 'base64url');
  assert.equal(publicBytes.length, 65);
  assert.equal(publicBytes[0], 4);
});

test('VAPID private key is a 32-byte P-256 scalar in base64url form', async () => {
  const pair = await createVapidKeyPair(webcrypto);
  assert.match(pair.vapidPrivateKey, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(Buffer.from(pair.vapidPrivateKey, 'base64url').length, 32);
});

test('each call produces an independent VAPID key pair', async () => {
  const first = await createVapidKeyPair(webcrypto);
  const second = await createVapidKeyPair(webcrypto);
  assert.notEqual(first.vapidPublicKey, second.vapidPublicKey);
  assert.notEqual(first.vapidPrivateKey, second.vapidPrivateKey);
});

test('key generation fails closed when Web Crypto is unavailable', async () => {
  await assert.rejects(
    () => createVapidKeyPair({}),
    /Web Crypto is required/,
  );
});
