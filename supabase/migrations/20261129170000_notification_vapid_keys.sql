-- Issue #43: provision one P-256 VAPID pair in Vault without exposing key material.
-- The Edge Function generates the pair; this RPC stores it atomically and only once.

CREATE OR REPLACE FUNCTION public.provision_notification_vapid_keys(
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
  IF p_public_key IS NULL OR p_public_key !~ '^[A-Za-z0-9_-]{87}$' THEN
    RAISE EXCEPTION 'VAPID public key must be an uncompressed P-256 point in base64url form'
      USING ERRCODE = '22023';
  END IF;

  IF p_private_key IS NULL OR p_private_key !~ '^[A-Za-z0-9_-]{43}$' THEN
    RAISE EXCEPTION 'VAPID private key must be a 32-byte base64url scalar'
      USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('notification_vapid_keys', 0));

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
    RAISE EXCEPTION 'VAPID Vault configuration is incomplete; refusing to overwrite either key'
      USING ERRCODE = '55000';
  END IF;

  PERFORM vault.create_secret(
    p_public_key,
    'notification_vapid_public_key',
    'Public P-256 VAPID key for Web Push subscriptions'
  );
  PERFORM vault.create_secret(
    p_private_key,
    'notification_vapid_private_key',
    'Private P-256 VAPID signing key for Web Push delivery'
  );

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.provision_notification_vapid_keys(text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.provision_notification_vapid_keys(text, text)
  TO service_role;
