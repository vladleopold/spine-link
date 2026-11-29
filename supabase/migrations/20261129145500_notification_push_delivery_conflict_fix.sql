-- Fix PL/pgSQL OUT-parameter ambiguity in push receipt insertion.
-- Refer to the unique constraint by name; OUT parameter subscription_id otherwise
-- conflicts with the target column in ON CONFLICT (outbox_id, subscription_id).

CREATE OR REPLACE FUNCTION public.prepare_notification_push_deliveries(
  p_outbox_id uuid,
  p_lease_token uuid
)
RETURNS TABLE (
  subscription_id uuid,
  status text,
  subscription_data jsonb
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, vault, extensions, public
AS $$
DECLARE
  v_upload_id text;
  v_event_type text;
  v_consent_purpose text;
  v_encryption_key text;
BEGIN
  SELECT item.upload_id, item.event_type
  INTO v_upload_id, v_event_type
  FROM public.notification_outbox AS item
  WHERE item.id = p_outbox_id
    AND item.status = 'processing'
    AND item.lease_token = p_lease_token
    AND item.locked_until > now()
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'outbox item is not leased or lease token is stale'
      USING ERRCODE = 'P0002';
  END IF;

  v_consent_purpose := CASE
    WHEN v_event_type = 'recovery_available' THEN 'recovery'
    ELSE 'upload_status'
  END;

  INSERT INTO public.notification_push_deliveries (outbox_id, subscription_id)
  SELECT p_outbox_id, subscription.id
  FROM public.notification_push_subscriptions AS subscription
  WHERE subscription.upload_id = v_upload_id
    AND subscription.consent_purpose IN (v_consent_purpose, 'all_updates')
    AND subscription.revoked_at IS NULL
  ON CONFLICT ON CONSTRAINT notification_push_deliveries_outbox_id_subscription_id_key
    DO NOTHING;

  IF EXISTS (
    SELECT 1
    FROM public.notification_push_deliveries AS delivery
    WHERE delivery.outbox_id = p_outbox_id
      AND delivery.status = 'pending'
  ) THEN
    SELECT decrypted_secret
    INTO v_encryption_key
    FROM vault.decrypted_secrets
    WHERE name = 'notification_encryption_key'
    LIMIT 1;

    IF v_encryption_key IS NULL THEN
      RAISE EXCEPTION 'notification encryption key is unavailable'
        USING ERRCODE = '55000';
    END IF;
  END IF;

  RETURN QUERY
  SELECT
    delivery.subscription_id,
    delivery.status,
    CASE
      WHEN delivery.status = 'pending' THEN
        extensions.pgp_sym_decrypt(subscription.subscription_ciphertext, v_encryption_key)::jsonb
      ELSE NULL::jsonb
    END
  FROM public.notification_push_deliveries AS delivery
  JOIN public.notification_push_subscriptions AS subscription
    ON subscription.id = delivery.subscription_id
  WHERE delivery.outbox_id = p_outbox_id
  ORDER BY delivery.created_at, delivery.subscription_id;
END;
$$;

REVOKE ALL ON FUNCTION public.prepare_notification_push_deliveries(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_notification_push_deliveries(uuid, uuid)
  TO service_role;
