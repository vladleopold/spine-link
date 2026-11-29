-- Issue #43: internally authenticate notification worker calls without
-- requiring a manually provisioned cron token. The random bearer token is
-- generated once and stored encrypted in Supabase Vault.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM vault.secrets WHERE name = 'notification_worker_token'
  ) THEN
    PERFORM vault.create_secret(
      encode(extensions.gen_random_bytes(32), 'hex'),
      'notification_worker_token',
      'Internal bearer token for the consent-aware notification worker'
    );
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.verify_notification_worker_token(p_token text)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, vault
AS $$
  SELECT coalesce(
    p_token IS NOT NULL
    AND length(p_token) = 64
    AND EXISTS (
      SELECT 1
      FROM vault.decrypted_secrets
      WHERE name = 'notification_worker_token'
        AND decrypted_secret = p_token
    ),
    false
  );
$$;

REVOKE ALL ON FUNCTION public.verify_notification_worker_token(text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_notification_worker_token(text)
  TO service_role;
