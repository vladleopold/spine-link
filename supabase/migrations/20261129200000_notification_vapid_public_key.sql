-- Issue #43: allow the app to read the public VAPID key without exposing the private key.
CREATE OR REPLACE FUNCTION public.get_notification_vapid_public_key()
RETURNS text
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = pg_catalog, vault
AS $$
  SELECT decrypted_secret
  FROM vault.decrypted_secrets
  WHERE name = 'notification_vapid_public_key'
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.get_notification_vapid_public_key()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_notification_vapid_public_key()
  TO service_role;
