-- Issue #43: provision a server-only VAPID keypair without external credentials.
-- The pair is generated inside the authenticated Edge Function and stored in Vault.
CREATE OR REPLACE FUNCTION public.store_notification_vapid_keys(
  p_public_key text,
  p_private_key text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, vault
AS $$
DECLARE
  public_exists boolean;
  private_exists boolean;
BEGIN
  PERFORM pg_advisory_xact_lock(731940281664);

  IF p_public_key IS NULL OR p_public_key !~ '^[A-Za-z0-9_-]{87}$'
     OR p_private_key IS NULL OR p_private_key !~ '^[A-Za-z0-9_-]{43}$' THEN
    RAISE EXCEPTION 'invalid P-256 VAPID key encoding' USING ERRCODE = '22023';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM vault.secrets WHERE name = 'notification_vapid_public_key'
  ) INTO public_exists;
  SELECT EXISTS (
    SELECT 1 FROM vault.secrets WHERE name = 'notification_vapid_private_key'
  ) INTO private_exists;

  IF public_exists AND private_exists THEN
    RETURN false;
  END IF;

  IF public_exists OR private_exists THEN
    RAISE EXCEPTION 'VAPID keypair is incomplete; refusing to overwrite it';
  END IF;

  PERFORM vault.create_secret(
    p_public_key,
    'notification_vapid_public_key',
    'Public P-256 VAPID key for browser push subscriptions'
  );
  PERFORM vault.create_secret(
    p_private_key,
    'notification_vapid_private_key',
    'Private P-256 VAPID key for server-side Web Push signing'
  );

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.store_notification_vapid_keys(text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.store_notification_vapid_keys(text, text)
  TO service_role;
