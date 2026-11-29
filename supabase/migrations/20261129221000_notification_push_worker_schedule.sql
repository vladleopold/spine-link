-- Schedule the already deployed, Vault-authenticated Web Push worker.
-- The worker token is read inside this SECURITY DEFINER function; it is never
-- embedded in cron.job.command or source control.

CREATE OR REPLACE FUNCTION public.invoke_notification_push_worker()
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, vault, net
AS $$
DECLARE
  worker_token text;
  request_id bigint;
BEGIN
  SELECT decrypted_secret
  INTO worker_token
  FROM vault.decrypted_secrets
  WHERE name = 'notification_worker_token'
  LIMIT 1;

  IF worker_token IS NULL OR worker_token !~ '^[a-f0-9]{64}$' THEN
    RETURN NULL;
  END IF;

  SELECT net.http_post(
    url := 'https://sctuuheqwwylptshfqlc.supabase.co/functions/v1/notification-push-worker',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-notification-worker-token', worker_token
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 5000
  )
  INTO request_id;

  RETURN request_id;
END;
$$;

REVOKE ALL ON FUNCTION public.invoke_notification_push_worker()
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.invoke_notification_push_worker()
  TO postgres;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM cron.job WHERE jobname = 'notification-push-worker'
  ) THEN
    PERFORM cron.schedule(
      'notification-push-worker',
      '* * * * *',
      'SELECT public.invoke_notification_push_worker();'
    );
  END IF;
END;
$$;
