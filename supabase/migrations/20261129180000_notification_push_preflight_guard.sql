-- Revalidate Push consent after endpoint decryption and immediately before provider I/O.
-- A revoke that wins before this RPC atomically kills the pending receipt.
-- A provider request already in flight cannot be recalled.

CREATE OR REPLACE FUNCTION public.notification_push_subscription_is_eligible(
  p_outbox_id uuid,
  p_lease_token uuid,
  p_subscription_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_upload_id text;
  v_event_type text;
  v_consent_purpose text;
  v_eligible boolean := false;
BEGIN
  SELECT item.upload_id, item.event_type
  INTO v_upload_id, v_event_type
  FROM public.notification_outbox AS item
  WHERE item.id = p_outbox_id
    AND item.status = 'processing'
    AND item.lease_token = p_lease_token
    AND item.locked_until > now();

  IF NOT FOUND THEN
    RAISE EXCEPTION 'outbox item is not leased or lease token is stale'
      USING ERRCODE = 'P0002';
  END IF;

  v_consent_purpose := CASE
    WHEN v_event_type = 'recovery_available' THEN 'recovery'
    ELSE 'upload_status'
  END;

  -- A consent change or revoke after initial preparation must cancel this receipt.
  UPDATE public.notification_push_deliveries AS delivery
  SET status = 'dead',
      last_error = 'push_consent_revoked_or_no_longer_eligible',
      updated_at = now()
  WHERE delivery.outbox_id = p_outbox_id
    AND delivery.subscription_id = p_subscription_id
    AND delivery.status = 'pending'
    AND EXISTS (
      SELECT 1
      FROM public.notification_push_subscriptions AS subscription
      WHERE subscription.id = delivery.subscription_id
        AND (
          subscription.revoked_at IS NOT NULL
          OR subscription.subscription_ciphertext = ''::bytea
          OR subscription.upload_id <> v_upload_id
          OR subscription.consent_purpose NOT IN (v_consent_purpose, 'all_updates')
        )
    );

  SELECT EXISTS (
    SELECT 1
    FROM public.notification_push_deliveries AS delivery
    JOIN public.notification_push_subscriptions AS subscription
      ON subscription.id = delivery.subscription_id
    WHERE delivery.outbox_id = p_outbox_id
      AND delivery.subscription_id = p_subscription_id
      AND delivery.status = 'pending'
      AND subscription.upload_id = v_upload_id
      AND subscription.revoked_at IS NULL
      AND subscription.subscription_ciphertext <> ''::bytea
      AND subscription.consent_purpose IN (v_consent_purpose, 'all_updates')
  )
  INTO v_eligible;

  RETURN v_eligible;
END;
$$;

REVOKE ALL ON FUNCTION public.notification_push_subscription_is_eligible(uuid, uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.notification_push_subscription_is_eligible(uuid, uuid, uuid)
  TO service_role;
