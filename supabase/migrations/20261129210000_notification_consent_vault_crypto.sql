-- Issue #43: allow the trusted consent Edge Function to read only the
-- notification crypto materials it needs. The function is not callable by
-- browser roles; it executes as its owner and returns values only to service_role.

CREATE OR REPLACE FUNCTION public.notification_consent_crypto_material()
RETURNS TABLE (
  encryption_key text,
  lookup_hmac_key text
)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = pg_catalog, vault
AS $$
  SELECT
    (
      SELECT decrypted_secret
      FROM vault.decrypted_secrets
      WHERE name = 'notification_encryption_key'
    ),
    (
      SELECT decrypted_secret
      FROM vault.decrypted_secrets
      WHERE name = 'notification_lookup_hmac_key'
    );
$$;

REVOKE ALL ON FUNCTION public.notification_consent_crypto_material()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.notification_consent_crypto_material()
  TO service_role;
