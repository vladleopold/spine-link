-- Remove encrypted Web Push endpoint material whenever a user revokes consent.
-- Retain only the HMAC endpoint digest and the revocation timestamp for audit/idempotency.
-- Also cancel pending deliveries so a later worker lease cannot deliver after unsubscribe.

CREATE OR REPLACE FUNCTION public.revoke_notification_push_subscriptions(
  p_upload_ids text[],
  p_endpoint text
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, vault, extensions, public
AS $$
DECLARE
  lookup_key text;
  endpoint_digest text;
  v_subscription_ids uuid[];
  revoked_count integer := 0;
BEGIN
  IF p_upload_ids IS NULL
     OR cardinality(p_upload_ids) < 1
     OR cardinality(p_upload_ids) > 100
     OR p_endpoint IS NULL
     OR length(p_endpoint) > 2048
     OR p_endpoint !~ '^https://[^[:space:]]+$' THEN
    RAISE EXCEPTION 'invalid push revocation request'
      USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM unnest(p_upload_ids) AS ids(upload_id)
    WHERE nullif(trim(ids.upload_id), '') IS NULL
       OR ids.upload_id <> trim(ids.upload_id)
       OR length(ids.upload_id) > 220
       OR ids.upload_id ~ '[[:cntrl:]]'
  ) THEN
    RAISE EXCEPTION 'invalid upload id'
      USING ERRCODE = '22023';
  END IF;

  SELECT decrypted_secret
  INTO lookup_key
  FROM vault.decrypted_secrets
  WHERE name = 'notification_lookup_hmac_key'
  LIMIT 1;

  IF lookup_key IS NULL THEN
    RAISE EXCEPTION 'notification lookup key is unavailable'
      USING ERRCODE = '55000';
  END IF;

  endpoint_digest := encode(
    extensions.hmac(
      convert_to(p_endpoint, 'UTF8'),
      decode(lookup_key, 'hex'),
      'sha256'
    ),
    'hex'
  );

  SELECT coalesce(array_agg(subscription.id), ARRAY[]::uuid[])
  INTO v_subscription_ids
  FROM public.notification_push_subscriptions AS subscription
  WHERE subscription.upload_id = ANY(p_upload_ids)
    AND subscription.endpoint_hash = endpoint_digest;

  SELECT count(*)::integer
  INTO revoked_count
  FROM public.notification_push_subscriptions AS subscription
  WHERE subscription.upload_id = ANY(p_upload_ids)
    AND subscription.endpoint_hash = endpoint_digest
    AND subscription.revoked_at IS NULL;

  UPDATE public.notification_push_subscriptions AS subscription
  SET revoked_at = coalesce(subscription.revoked_at, now()),
      subscription_ciphertext = ''::bytea
  WHERE subscription.id = ANY(v_subscription_ids);

  UPDATE public.notification_push_deliveries AS delivery
  SET status = 'dead',
      last_error = 'push_consent_revoked',
      updated_at = now()
  WHERE delivery.subscription_id = ANY(v_subscription_ids)
    AND delivery.status = 'pending';

  RETURN revoked_count;
END;
$$;

REVOKE ALL ON FUNCTION public.revoke_notification_push_subscriptions(text[], text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_notification_push_subscriptions(text[], text)
  TO service_role;

CREATE OR REPLACE FUNCTION public.revoke_notification_push_uploads(
  p_upload_ids text[]
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_subscription_ids uuid[];
  v_revoked_count integer := 0;
BEGIN
  IF p_upload_ids IS NULL
     OR cardinality(p_upload_ids) < 1
     OR cardinality(p_upload_ids) > 100 THEN
    RAISE EXCEPTION 'one to one hundred upload ids are required'
      USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM unnest(p_upload_ids) AS ids(upload_id)
    WHERE nullif(trim(ids.upload_id), '') IS NULL
       OR ids.upload_id <> trim(ids.upload_id)
       OR length(ids.upload_id) > 220
       OR ids.upload_id ~ '[[:cntrl:]]'
  ) THEN
    RAISE EXCEPTION 'invalid upload id'
      USING ERRCODE = '22023';
  END IF;

  SELECT coalesce(array_agg(subscription.id), ARRAY[]::uuid[])
  INTO v_subscription_ids
  FROM public.notification_push_subscriptions AS subscription
  WHERE subscription.upload_id = ANY(p_upload_ids);

  SELECT count(*)::integer
  INTO v_revoked_count
  FROM public.notification_push_subscriptions AS subscription
  WHERE subscription.upload_id = ANY(p_upload_ids)
    AND subscription.revoked_at IS NULL;

  UPDATE public.notification_push_subscriptions AS subscription
  SET revoked_at = coalesce(subscription.revoked_at, now()),
      subscription_ciphertext = ''::bytea
  WHERE subscription.id = ANY(v_subscription_ids);

  UPDATE public.notification_push_deliveries AS delivery
  SET status = 'dead',
      last_error = 'push_consent_revoked',
      updated_at = now()
  WHERE delivery.subscription_id = ANY(v_subscription_ids)
    AND delivery.status = 'pending';

  RETURN v_revoked_count;
END;
$$;

REVOKE ALL ON FUNCTION public.revoke_notification_push_uploads(text[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_notification_push_uploads(text[])
  TO service_role;

-- Keep the encrypted email delivery ledger out of browser-facing roles.
ALTER TABLE public.notification_email_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.notification_email_deliveries
  FROM PUBLIC, anon, authenticated;
DROP POLICY IF EXISTS notification_email_deliveries_deny_browser
  ON public.notification_email_deliveries;
CREATE POLICY notification_email_deliveries_deny_browser
  ON public.notification_email_deliveries
  AS RESTRICTIVE
  FOR ALL
  TO anon, authenticated
  USING (false)
  WITH CHECK (false);
