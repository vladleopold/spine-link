import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  createVapidKeyPair,
  decodeBase64Url,
} from '../supabase/functions/notification-vapid-provision/vapid-keys.mjs';

const migration = fs.readFileSync(
  new URL('../supabase/migrations/20261129170000_notification_vapid_keys.sql', import.meta.url),
  'utf8',
);
const worker = fs.readFileSync(
  new URL('../supabase/functions/notification-vapid-provision/index.ts', import.meta.url),
  'utf8',
);

test('generates a valid P-256 VAPID keypair in Web Push wire format', async () => {
  const keys = await createVapidKeyPair();
  const publicBytes = decodeBase64Url(keys.publicKey);
  const privateBytes = decodeBase64Url(keys.privateKey);

  assert.equal(publicBytes.length, 65);
  assert.equal(publicBytes[0], 4, 'public key must use the uncompressed P-256 point format');
  assert.equal(privateBytes.length, 32);
  assert.match(keys.publicKey, /^[A-Za-z0-9_-]{87}$/);
  assert.match(keys.privateKey, /^[A-Za-z0-9_-]{43}$/);

  const x = Buffer.from(publicBytes.slice(1, 33)).toString('base64url');
  const y = Buffer.from(publicBytes.slice(33, 65)).toString('base64url');
  const d = keys.privateKey;
  const publicKey = await crypto.subtle.importKey(
    'jwk',
    { kty: 'EC', crv: 'P-256', x, y, ext: true, key_ops: ['verify'] },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['verify'],
  );
  const privateKey = await crypto.subtle.importKey(
    'jwk',
    { kty: 'EC', crv: 'P-256', x, y, d, ext: true, key_ops: ['sign'] },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  const message = new TextEncoder().encode('spine-link-vapid-key-pair-check');
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    message,
  );
  assert.equal(
    await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, publicKey, signature, message),
    true,
  );
});

test('VAPID key Vault provisioning is atomic, one-time and service-role-only', () => {
  assert.match(migration, /pg_advisory_xact_lock/);
  assert.match(migration, /notification_vapid_public_key/);
  assert.match(migration, /notification_vapid_private_key/);
  assert.match(migration, /vault\.create_secret/);
  assert.match(migration, /p_public_key !~ '\^\[A-Za-z0-9_-\]\{87\}\$'/);
  assert.match(migration, /p_private_key !~ '\^\[A-Za-z0-9_-\]\{43\}\$'/);
  assert.match(migration, /IF public_exists AND private_exists THEN\s+RETURN false/s);
  assert.match(migration, /IF public_exists OR private_exists THEN\s+RAISE EXCEPTION/s);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.provision_notification_vapid_keys\(text, text\)\s+FROM PUBLIC, anon, authenticated/i);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.provision_notification_vapid_keys\(text, text\)\s+TO service_role/i);
});

test('VAPID provisioning requires the Vault worker token before reading or writing crypto material', () => {
  const authIndex = worker.indexOf('verify_notification_worker_token');
  const cryptoIndex = worker.indexOf('notification_worker_crypto_status');
  const provisionIndex = worker.indexOf('provision_notification_vapid_keys');
  assert.ok(authIndex >= 0 && cryptoIndex > authIndex && provisionIndex > cryptoIndex);
  assert.match(worker, /x-notification-worker-token/);
  assert.match(worker, /SUPABASE_SECRET_KEYS/);
  assert.match(worker, /notification_worker_crypto_status/);
  assert.match(worker, /if \(publicConfigured && privateConfigured\)/);
  assert.doesNotMatch(worker, /console\.(?:log|info|warn|error)\([^)]*(?:privateKey|publicKey)/i);
  assert.doesNotMatch(worker, /JSON\.stringify\(\{[^}]*privateKey/);
});

test('VAPID endpoint never returns private or public key material', () => {
  assert.match(worker, /return json\(\{\s*ok: true,\s*configured: true,\s*created:/);
  assert.doesNotMatch(worker, /return json\(\{[^}]*publicKey/i);
  assert.doesNotMatch(worker, /return json\(\{[^}]*privateKey/i);
});
