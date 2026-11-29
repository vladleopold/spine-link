import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { createNotificationKeyMaterial } from '../supabase/functions/notification-key-bootstrap/crypto.js';

test('notification encryption key is a fresh 256-bit base64url key', async () => {
  const material = await createNotificationKeyMaterial(webcrypto);
  assert.match(material.encryptionKey, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(Buffer.from(material.encryptionKey, 'base64url').length, 32);
});

test('VAPID public key uses the uncompressed P-256 point format', async () => {
  const material = await createNotificationKeyMaterial(webcrypto);
  assert.match(material.vapidPublicKey, /^[A-Za-z0-9_-]{87}$/);
  const publicBytes = Buffer.from(material.vapidPublicKey, 'base64url');
  assert.equal(publicBytes.length, 65);
  assert.equal(publicBytes[0], 4);
});

test('VAPID private key is a 32-byte P-256 scalar in base64url form', async () => {
  const material = await createNotificationKeyMaterial(webcrypto);
  assert.match(material.vapidPrivateKey, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(Buffer.from(material.vapidPrivateKey, 'base64url').length, 32);
});

test('each bootstrap produces independent encryption and VAPID material', async () => {
  const first = await createNotificationKeyMaterial(webcrypto);
  const second = await createNotificationKeyMaterial(webcrypto);
  assert.notEqual(first.encryptionKey, second.encryptionKey);
  assert.notEqual(first.vapidPublicKey, second.vapidPublicKey);
  assert.notEqual(first.vapidPrivateKey, second.vapidPrivateKey);
});

test('key generation fails closed when Web Crypto is unavailable', async () => {
  await assert.rejects(
    () => createNotificationKeyMaterial({}),
    /Web Crypto is required/,
  );
});
