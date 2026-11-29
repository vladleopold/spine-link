import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const migration = fs.readFileSync(
  new URL('../supabase/migrations/20261129142000_notification_vapid_keys.sql', import.meta.url),
  'utf8',
);
const worker = fs.readFileSync(
  new URL('../supabase/functions/notification-vapid-bootstrap/index.ts', import.meta.url),
  'utf8',
);

test('VAPID key storage validates uncompressed P-256 public and private scalar encodings', () => {
  assert.match(migration, /p_public_key\s*!~\s*'\^\[A-Za-z0-9_-\]\{87\}\$'/);
  assert.match(migration, /p_private_key\s*!~\s*'\^\[A-Za-z0-9_-\]\{43\}\$'/);
});

test('VAPID key storage is idempotent and refuses partial replacement', () => {
  assert.match(migration, /pg_advisory_xact_lock/);
  assert.match(migration, /IF public_exists AND private_exists THEN\s+RETURN false/s);
  assert.match(migration, /IF public_exists OR private_exists THEN\s+RAISE EXCEPTION/s);
  assert.equal((migration.match(/vault\.create_secret/g) || []).length, 2);
});

test('only service_role can store VAPID keys', () => {
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.store_notification_vapid_keys\(text, text\)\s+FROM PUBLIC, anon, authenticated/i);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.store_notification_vapid_keys\(text, text\)\s+TO service_role/i);
});

test('bootstrap authenticates the Vault worker token before generating a keypair', () => {
  assert.match(worker, /x-notification-worker-token/);
  assert.match(worker, /verify_notification_worker_token/);
  assert.match(worker, /generateKey\(\s*\{\s*name:\s*["']ECDSA["'],\s*namedCurve:\s*["']P-256["']/s);
});

test('bootstrap stores only the VAPID public key and private scalar in Vault', () => {
  assert.match(worker, /exportKey\(["']raw["'],\s*keyPair\.publicKey\)/);
  assert.match(worker, /exportKey\(["']jwk["'],\s*keyPair\.privateKey\)/);
  assert.match(worker, /privateJwk\.d/);
  assert.match(worker, /store_notification_vapid_keys/);
  assert.doesNotMatch(worker, /return json\(\{[^}]*privateKey/s);
});

test('bootstrap returns status only, not VAPID key material', () => {
  const response = worker.slice(worker.lastIndexOf('return json({'));
  assert.doesNotMatch(response, /privateKey|publicKey/);
  assert.match(response, /created/);
});
