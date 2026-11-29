-- Revoking an anonymous recovery key must revoke any push subscriptions
-- associated with the account's uploads before private recovery metadata is removed.
-- Clear encrypted endpoint payloads and pending delivery receipts so no later
-- worker invocation can deliver notifications from a revoked consent scope.

CREATE OR REPLACE FUNCTION public.revoke_notification_push_uploads(
  p_upload_ids text[]
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_revoked_ids uuid[];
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
       OR length(trim(ids.upload_id)) > 220
       OR ids.upload_id ~ '[[:cntrl:]]'
  ) THEN
    RAISE EXCEPTION 'invalid upload id'
      USING ERRCODE = '22023';
  END IF;

  WITH revoked AS (
    UPDATE public.notification_push_subscriptions AS subscription
    SET revoked_at = coalesce(subscription.revoked_at, now()),
        subscription_ciphertext = ''::bytea
    WHERE subscription.upload_id = ANY (
      SELECT DISTINCT trim(ids.upload_id)
      FROM unnest(p_upload_ids) AS ids(upload_id)
    )
      AND subscription.revoked_at IS NULL
    RETURNING subscription.id
  )
  SELECT coalesce(array_agg(revoked.id), ARRAY[]::uuid[])
  INTO v_revoked_ids
  FROM revoked;

  UPDATE public.notification_push_deliveries AS delivery
  SET status = 'dead',
      last_error = 'push_consent_revoked',
      updated_at = now()
  WHERE delivery.subscription_id = ANY(v_revoked_ids)
    AND delivery.status = 'pending';

  v_revoked_count := cardinality(v_revoked_ids);
  RETURN v_revoked_count;
END;
$$;

REVOKE ALL ON FUNCTION public.revoke_notification_push_uploads(text[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_notification_push_uploads(text[])
  TO service_role;
