-- Issue #43: generate independent server-only cryptographic keys in Vault.
-- Values are created only when missing and are never returned by SQL functions.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM vault.secrets WHERE name = 'notification_encryption_key'
  ) THEN
    PERFORM vault.create_secret(
      encode(extensions.gen_random_bytes(32), 'hex'),
      'notification_encryption_key',
      'AES-256-GCM key for encrypted notification contact and push data'
    );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM vault.secrets WHERE name = 'notification_lookup_hmac_key'
  ) THEN
    PERFORM vault.create_secret(
      encode(extensions.gen_random_bytes(32), 'hex'),
      'notification_lookup_hmac_key',
      'HMAC-SHA-256 key for private notification contact lookups'
    );
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.notification_worker_crypto_status()
RETURNS TABLE (
  encryption_key_configured boolean,
  lookup_hmac_key_configured boolean,
  vapid_public_key_configured boolean,
  vapid_private_key_configured boolean
)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = pg_catalog, vault
AS $$
  SELECT
    EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'notification_encryption_key'),
    EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'notification_lookup_hmac_key'),
    EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'notification_vapid_public_key'),
    EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'notification_vapid_private_key');
$$;

REVOKE ALL ON FUNCTION public.notification_worker_crypto_status()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.notification_worker_crypto_status()
  TO service_role;
