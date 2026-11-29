import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  decodeVaultHexKey,
  readVaultCryptoMaterial,
  supabaseServiceHeaders,
} from '../supabase/functions/notification-consent/crypto.mjs';

const source = fs.readFileSync(
  new URL('../supabase/functions/notification-consent/index.ts', import.meta.url),
  'utf8',
);
const migration = fs.readFileSync(
  new URL('../supabase/migrations/20261129210000_notification_consent_vault_crypto.sql', import.meta.url),
  'utf8',
);

test('Vault crypto keys are parsed only as 32-byte hexadecimal secrets', () => {
  assert.deepEqual(decodeVaultHexKey('00'.repeat(32)), new Uint8Array(32));
  assert.equal(decodeVaultHexKey('ab'.repeat(31)), null);
  assert.equal(decodeVaultHexKey('g0'.repeat(32)), null);
  assert.equal(decodeVaultHexKey('A1'.repeat(32)), null);
  assert.equal(decodeVaultHexKey('A1'.repeat(32).toLowerCase()).length, 32);
});

test('Vault RPC response supports PostgREST row arrays and rejects partial material', () => {
  const expected = {
    encryptionKey: new Uint8Array(32).fill(7),
    lookupKey: new Uint8Array(32).fill(9),
  };
  const row = {
    encryption_key: '07'.repeat(32),
    lookup_hmac_key: '09'.repeat(32),
  };
  assert.deepEqual(readVaultCryptoMaterial([row]), expected);
  assert.deepEqual(readVaultCryptoMaterial(row), expected);
  assert.equal(readVaultCryptoMaterial([{ ...row, lookup_hmac_key: null }]), null);
});

test('new Supabase secret API keys are sent on apikey only; legacy JWTs retain Bearer fallback', () => {
  const current = supabaseServiceHeaders({ key: 'sb_secret_placeholder', legacyJwt: false });
  assert.equal(current.apikey, 'sb_secret_placeholder');
  assert.equal(current.Authorization, undefined);

  const legacy = supabaseServiceHeaders({ key: 'legacy.jwt.value', legacyJwt: true });
  assert.equal(legacy.apikey, 'legacy.jwt.value');
  assert.equal(legacy.Authorization, 'Bearer legacy.jwt.value');
});

test('consent function reads crypto material through the privileged Vault RPC, not env vars', () => {
  assert.match(source, /notification_consent_crypto_material/);
  assert.match(source, /readVaultCryptoMaterial/);
  assert.doesNotMatch(source, /Deno\.env\.get\(["']NOTIFICATION_(?:ENCRYPTION|LOOKUP_HMAC)_KEY["']\)/);
  assert.match(source, /supabaseServiceHeaders/);
  assert.match(source, /getCryptoMaterial/);
});

test('Vault material RPC is restricted to service_role and cannot be executed by browser roles', () => {
  assert.match(migration, /RETURNS TABLE\s*\(\s*encryption_key text,\s*lookup_hmac_key text/s);
  assert.match(migration, /FROM vault\.decrypted_secrets/);
  assert.match(migration, /name = 'notification_encryption_key'/);
  assert.match(migration, /name = 'notification_lookup_hmac_key'/);
  assert.match(migration, /SECURITY DEFINER/);
  assert.match(migration, /SET search_path = pg_catalog, vault/);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.notification_consent_crypto_material\(\)\s+FROM PUBLIC, anon, authenticated/i);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.notification_consent_crypto_material\(\)\s+TO service_role/i);
});

test('public readiness checks only Vault presence booleans, never decrypted key material', () => {
  const statusHelper = source.slice(
    source.indexOf('async function getCryptoStatus'),
    source.indexOf('async function getCryptoMaterial'),
  );
  assert.match(statusHelper, /notification_worker_crypto_status/);
  assert.match(statusHelper, /encryption_key_configured/);
  assert.match(statusHelper, /lookup_hmac_key_configured/);
  const statusRoute = source.slice(
    source.indexOf('if (url.searchParams.get("status") === "1")'),
    source.indexOf('\\n\\n    const contactId'),
  );
  assert.match(statusRoute, /getCryptoStatus/);
  assert.doesNotMatch(statusRoute, /getCryptoMaterial|readVaultCryptoMaterial/);
});

test('Vault keys never enter consent responses or application logs', () => {
  assert.doesNotMatch(source, /console\.(?:log|info|warn|error)\([^)]*(?:encryptionKey|lookupKey|decrypted_secret)/i);
  assert.doesNotMatch(source, /return json\(\{[^}]*encryptionKey/s);
  assert.doesNotMatch(source, /return json\(\{[^}]*lookupKey/s);
});
