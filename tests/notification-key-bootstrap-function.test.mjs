import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(
  new URL('../supabase/functions/notification-key-bootstrap/index.ts', import.meta.url),
  'utf8',
);

test('key bootstrap has its own high-entropy Vault token authentication gate', () => {
  assert.match(source, /x-notification-worker-token/);
  assert.match(source, /verify_notification_worker_token/);
  assert.match(source, /\^\[a-f0-9\]\{64\}\$/);
});

test('key bootstrap stores all key material through the restricted server RPC', () => {
  assert.match(source, /store_notification_crypto_keys/);
  assert.match(source, /p_encryption_key:\s*material\.encryptionKey/);
  assert.match(source, /p_vapid_public_key:\s*material\.vapidPublicKey/);
  assert.match(source, /p_vapid_private_key:\s*material\.vapidPrivateKey/);
});

test('bootstrap never returns or logs private cryptographic key material', () => {
  const returnBlock = source.slice(source.lastIndexOf('return json({'));
  assert.doesNotMatch(returnBlock, /material\.|vapidPrivateKey|encryptionKey|console\./i);
  assert.match(source, /Never return, log, or persist the private key or encryption key outside Vault/);
});

test('bootstrap supports the current secret API key and legacy JWT fallback', () => {
  assert.match(source, /SUPABASE_SECRET_KEYS/);
  assert.match(source, /serverKey\.legacyJwt/);
  assert.match(source, /headers\.Authorization = `Bearer \$\{serverKey\.key\}`/);
});
