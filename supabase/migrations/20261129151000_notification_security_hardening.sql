-- Tighten anonymous access to notification internals.
-- The public-key Edge Function reads the VAPID public key using service_role;
-- the SQL RPC itself must not be directly callable through PostgREST by browsers.

REVOKE ALL ON FUNCTION public.get_notification_vapid_public_key()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_notification_vapid_public_key()
  TO service_role;

DROP POLICY IF EXISTS notification_push_deliveries_deny_browser
  ON public.notification_push_deliveries;

CREATE POLICY notification_push_deliveries_deny_browser
  ON public.notification_push_deliveries
  AS RESTRICTIVE
  FOR ALL
  TO anon, authenticated
  USING (false)
  WITH CHECK (false);
