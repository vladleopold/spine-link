-- Revalidate Push consent after endpoint decryption and immediately before provider I/O.
-- A revoke that wins before this RPC atomically kills the pending receipt.
-- This narrows but cannot eliminate the external-provider race: a request concurrent
-- with revocation may already be in flight and cannot be recalled.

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
  v_eligible boolean := false;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.notification_outbox AS item
    WHERE item.id = p_outbox_id
      AND item.status = 'processing'
      AND item.lease_token = p_lease_token
      AND item.locked_until > now()
  ) THEN
    RAISE EXCEPTION 'outbox item is not leased or lease token is stale'
      USING ERRCODE = 'P0002';
  END IF;

  -- Some consent-revocation paths only mark revoked_at. Finalize their
  -- pending receipt here as well, before deciding whether provider I/O is safe.
  UPDATE public.notification_push_deliveries AS delivery
  SET status = 'dead',
      last_error = 'push_consent_revoked',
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
      AND subscription.revoked_at IS NULL
      AND subscription.subscription_ciphertext <> ''::bytea
  )
  INTO v_eligible;

  RETURN v_eligible;
END;
$$;

REVOKE ALL ON FUNCTION public.notification_push_subscription_is_eligible(uuid, uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.notification_push_subscription_is_eligible(uuid, uuid, uuid)
  TO service_role;
