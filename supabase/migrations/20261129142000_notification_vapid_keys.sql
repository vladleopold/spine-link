-- Issue #43: store only the VAPID pair in Vault.
-- The AES-256-GCM and lookup HMAC keys are provisioned by
-- 20261129141000_notification_crypto_vault.sql and are deliberately untouched.

CREATE OR REPLACE FUNCTION public.store_notification_vapid_keys(
  p_vapid_public_key text,
  p_vapid_private_key text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, vault
AS $$
DECLARE
  public_exists boolean;
  private_exists boolean;
BEGIN
  IF p_vapid_public_key !~ '^[A-Za-z0-9_-]{87}$'
    OR p_vapid_private_key !~ '^[A-Za-z0-9_-]{43}$' THEN
    RAISE EXCEPTION 'invalid P-256 VAPID key material'
      USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('spine-link:notification-vapid:v1'));

  SELECT
    EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'notification_vapid_public_key'),
    EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'notification_vapid_private_key')
  INTO public_exists, private_exists;

  IF public_exists AND private_exists THEN
    RETURN jsonb_build_object('created', false, 'configured', true);
  END IF;

  IF public_exists OR private_exists THEN
    RAISE EXCEPTION 'VAPID key pair is incomplete; refusing implicit rotation'
      USING ERRCODE = '55000';
  END IF;

  PERFORM vault.create_secret(
    p_vapid_public_key,
    'notification_vapid_public_key',
    'Public P-256 VAPID key for browser Web Push subscriptions'
  );
  PERFORM vault.create_secret(
    p_vapid_private_key,
    'notification_vapid_private_key',
    'Private P-256 VAPID key for server-side Web Push signing'
  );

  RETURN jsonb_build_object('created', true, 'configured', true);
END;
$$;

REVOKE ALL ON FUNCTION public.store_notification_vapid_keys(text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.store_notification_vapid_keys(text, text)
  TO service_role;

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
