-- Report the scheduled notification worker without exposing cron command text.
CREATE OR REPLACE FUNCTION public.notification_worker_runtime_status()
RETURNS TABLE (worker_scheduled boolean)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = pg_catalog, cron
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM cron.job
    WHERE jobname = 'notification-push-worker'
      AND active = true
  );
$$;

REVOKE ALL ON FUNCTION public.notification_worker_runtime_status()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.notification_worker_runtime_status()
  TO service_role;
