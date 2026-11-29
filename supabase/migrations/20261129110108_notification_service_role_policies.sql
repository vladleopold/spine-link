-- Make the intended server-only access path explicit to the database linter.
-- Browser roles deliberately have no policy and therefore remain denied by RLS.

CREATE POLICY notification_contacts_service_role_all
  ON public.notification_contacts
  FOR ALL TO service_role
  USING (true)
  WITH CHECK (true);

CREATE POLICY notification_push_subscriptions_service_role_all
  ON public.notification_push_subscriptions
  FOR ALL TO service_role
  USING (true)
  WITH CHECK (true);

CREATE POLICY notification_outbox_service_role_all
  ON public.notification_outbox
  FOR ALL TO service_role
  USING (true)
  WITH CHECK (true);
