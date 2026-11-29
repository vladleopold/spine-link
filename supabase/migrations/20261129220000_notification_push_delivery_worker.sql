-- Issue #43: per-subscription idempotency and lease-safe Web Push delivery.
-- This migration deliberately does not schedule the worker; the Edge Function
-- must be deployed before the scheduler migration is applied.

CREATE TABLE IF NOT EXISTS public.notification_push_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  outbox_id uuid NOT NULL REFERENCES public.notification_outbox(id) ON DELETE CASCADE,
  subscription_id uuid NOT NULL REFERENCES public.notification_push_subscriptions(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'sent', 'dead')),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  locked_until timestamptz,
  lease_token uuid,
  last_error text,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (outbox_id, subscription_id),
  CONSTRAINT sent_push_delivery_has_timestamp CHECK (status <> 'sent' OR sent_at IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS notification_push_deliveries_due_idx
  ON public.notification_push_deliveries (next_attempt_at, created_at)
  WHERE status IN ('pending', 'processing');

ALTER TABLE public.notification_push_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.notification_push_deliveries FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.notification_push_deliveries TO service_role;

CREATE OR REPLACE FUNCTION public.claim_push_notification_outbox(
  p_limit integer DEFAULT 10,
  p_lease_seconds integer DEFAULT 900
)
RETURNS SETOF public.notification_outbox
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH expired AS (
    UPDATE public.notification_outbox
    SET status = 'dead',
        locked_until = NULL,
        lease_token = NULL,
        last_error = coalesce(last_error, 'push worker lease expired at retry limit'),
        updated_at = now()
    WHERE status = 'processing'
      AND locked_until < now()
      AND attempt_count >= 120
    RETURNING id
  ),
  candidates AS (
    SELECT item.id
    FROM public.notification_outbox AS item
    WHERE (
      item.status = 'pending'
      OR (item.status = 'processing' AND item.locked_until < now())
    )
      AND item.next_attempt_at <= now()
      AND item.attempt_count < 120
      AND item.event_type IN ('upload_received', 'files_ready', 'recovery_available')
      AND EXISTS (
        SELECT 1
        FROM public.notification_push_subscriptions AS subscription
        WHERE subscription.upload_id = item.upload_id
          AND subscription.revoked_at IS NULL
          AND subscription.consent_purpose = CASE
            WHEN item.event_type = 'recovery_available' THEN 'recovery'
            ELSE 'upload_status'
          END
      )
      -- Email recipients must not be silently skipped by the push-only worker.
      -- A future multi-channel worker may claim these rows once email delivery exists.
      AND NOT EXISTS (
        SELECT 1
        FROM public.notification_contacts AS contact
        WHERE contact.upload_id = item.upload_id
          AND contact.status = 'verified'
          AND contact.consent_purpose = CASE
            WHEN item.event_type = 'recovery_available' THEN 'recovery'
            ELSE 'upload_status'
          END
      )
      AND NOT EXISTS (
        SELECT 1 FROM expired WHERE expired.id = item.id
      )
    ORDER BY item.next_attempt_at, item.created_at
    FOR UPDATE OF item SKIP LOCKED
    LIMIT greatest(1, least(coalesce(p_limit, 10), 50))
  )
  UPDATE public.notification_outbox AS item
  SET status = 'processing',
      attempt_count = item.attempt_count + 1,
      locked_until = now() + make_interval(secs => greatest(60, least(coalesce(p_lease_seconds, 900), 900))),
      lease_token = gen_random_uuid(),
      updated_at = now()
  FROM candidates
  WHERE item.id = candidates.id
  RETURNING item.*;
$$;

CREATE OR REPLACE FUNCTION public.claim_notification_push_deliveries(
  p_outbox_id uuid,
  p_outbox_lease_token uuid,
  p_limit integer DEFAULT 20,
  p_lease_seconds integer DEFAULT 300
)
RETURNS TABLE (
  delivery_id uuid,
  lease_token uuid,
  subscription_id uuid,
  outbox_id uuid,
  upload_id text,
  event_type text,
  subscription jsonb
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, vault, extensions
AS $$
DECLARE
  target_upload_id text;
  target_event_type text;
  encryption_key text;
BEGIN
  SELECT item.upload_id, item.event_type
  INTO target_upload_id, target_event_type
  FROM public.notification_outbox AS item
  WHERE item.id = p_outbox_id
    AND item.status = 'processing'
    AND item.lease_token = p_outbox_lease_token
    AND item.locked_until > now()
  FOR UPDATE;

  IF target_upload_id IS NULL THEN
    RAISE EXCEPTION 'push outbox lease is missing or stale' USING ERRCODE = 'P0002';
  END IF;

  SELECT secret.decrypted_secret
  INTO encryption_key
  FROM vault.decrypted_secrets AS secret
  WHERE secret.name = 'notification_encryption_key'
  LIMIT 1;

  IF encryption_key IS NULL THEN
    RAISE EXCEPTION 'notification encryption key is unavailable' USING ERRCODE = '55000';
  END IF;

  INSERT INTO public.notification_push_deliveries (outbox_id, subscription_id)
  SELECT p_outbox_id, subscription.id
  FROM public.notification_push_subscriptions AS subscription
  WHERE subscription.upload_id = target_upload_id
    AND subscription.revoked_at IS NULL
    AND subscription.consent_purpose = CASE
      WHEN target_event_type = 'recovery_available' THEN 'recovery'
      ELSE 'upload_status'
    END
  ON CONFLICT (outbox_id, subscription_id) DO NOTHING;

  UPDATE public.notification_push_deliveries AS delivery
  SET status = 'dead',
      locked_until = NULL,
      lease_token = NULL,
      last_error = coalesce(delivery.last_error, 'push delivery lease expired at retry limit'),
      updated_at = now()
  WHERE delivery.outbox_id = p_outbox_id
    AND delivery.status = 'processing'
    AND delivery.locked_until < now()
    AND delivery.attempt_count >= 12;

  RETURN QUERY
  WITH candidates AS (
    SELECT delivery.id
    FROM public.notification_push_deliveries AS delivery
    JOIN public.notification_push_subscriptions AS subscription
      ON subscription.id = delivery.subscription_id
    WHERE delivery.outbox_id = p_outbox_id
      AND delivery.status IN ('pending', 'processing')
      AND delivery.next_attempt_at <= now()
      AND delivery.attempt_count < 12
      AND (delivery.status = 'pending' OR delivery.locked_until < now())
      AND subscription.revoked_at IS NULL
    ORDER BY delivery.next_attempt_at, delivery.created_at
    FOR UPDATE OF delivery SKIP LOCKED
    LIMIT greatest(1, least(coalesce(p_limit, 20), 100))
  ),
  leased AS (
    UPDATE public.notification_push_deliveries AS delivery
    SET status = 'processing',
        attempt_count = delivery.attempt_count + 1,
        locked_until = now() + make_interval(secs => greatest(30, least(coalesce(p_lease_seconds, 300), 900))),
        lease_token = gen_random_uuid(),
        updated_at = now()
    FROM candidates
    WHERE delivery.id = candidates.id
    RETURNING delivery.id, delivery.lease_token, delivery.subscription_id, delivery.outbox_id
  )
  SELECT
    leased.id,
    leased.lease_token,
    leased.subscription_id,
    leased.outbox_id,
    target_upload_id,
    target_event_type,
    extensions.pgp_sym_decrypt(subscription.subscription_ciphertext, encryption_key)::jsonb
  FROM leased
  JOIN public.notification_push_subscriptions AS subscription
    ON subscription.id = leased.subscription_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.finish_notification_push_delivery(
  p_delivery_id uuid,
  p_lease_token uuid,
  p_success boolean,
  p_permanent boolean DEFAULT false,
  p_error text DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  delivery_row public.notification_push_deliveries;
BEGIN
  UPDATE public.notification_push_deliveries AS delivery
  SET status = CASE
        WHEN p_success THEN 'sent'
        WHEN p_permanent OR delivery.attempt_count >= 12 THEN 'dead'
        ELSE 'pending'
      END,
      sent_at = CASE WHEN p_success THEN now() ELSE NULL END,
      last_error = CASE WHEN p_success THEN NULL ELSE left(coalesce(p_error, 'push_delivery_failed'), 100) END,
      next_attempt_at = CASE
        WHEN p_success OR p_permanent OR delivery.attempt_count >= 12 THEN delivery.next_attempt_at
        ELSE now() + make_interval(secs => least(21600, (30 * power(2, least(delivery.attempt_count, 10)))::integer))
      END,
      locked_until = NULL,
      lease_token = NULL,
      updated_at = now()
  WHERE delivery.id = p_delivery_id
    AND delivery.status = 'processing'
    AND delivery.lease_token = p_lease_token
  RETURNING delivery.* INTO delivery_row;

  IF delivery_row.id IS NULL THEN
    RAISE EXCEPTION 'push delivery lease is missing or stale' USING ERRCODE = 'P0002';
  END IF;

  IF p_permanent AND NOT p_success THEN
    UPDATE public.notification_push_subscriptions
    SET revoked_at = coalesce(revoked_at, now())
    WHERE id = delivery_row.subscription_id
      AND revoked_at IS NULL;
  END IF;

  RETURN delivery_row.status;
END;
$$;

CREATE OR REPLACE FUNCTION public.finish_push_notification_outbox(
  p_outbox_id uuid,
  p_lease_token uuid
)
RETURNS public.notification_outbox
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  outbox_row public.notification_outbox;
  total_count integer;
  open_count integer;
  dead_count integer;
  retry_at timestamptz;
  next_status text;
BEGIN
  SELECT * INTO outbox_row
  FROM public.notification_outbox AS item
  WHERE item.id = p_outbox_id
    AND item.status = 'processing'
    AND item.lease_token = p_lease_token
    AND item.locked_until > now()
  FOR UPDATE;

  IF outbox_row.id IS NULL THEN
    RAISE EXCEPTION 'push outbox lease is missing or stale' USING ERRCODE = 'P0002';
  END IF;

  SELECT
    count(*)::integer,
    count(*) FILTER (WHERE status IN ('pending', 'processing'))::integer,
    count(*) FILTER (WHERE status = 'dead')::integer,
    min(CASE
      WHEN status = 'processing' THEN greatest(next_attempt_at, coalesce(locked_until, now()))
      ELSE next_attempt_at
    END)
  INTO total_count, open_count, dead_count, retry_at
  FROM public.notification_push_deliveries
  WHERE outbox_id = p_outbox_id;

  IF total_count = 0 THEN
    next_status := 'pending';
    retry_at := now() + interval '5 minutes';
  ELSIF open_count > 0 AND outbox_row.attempt_count < 120 THEN
    next_status := 'pending';
    retry_at := coalesce(retry_at, now() + interval '1 minute');
  ELSIF open_count > 0 THEN
    next_status := 'dead';
  ELSIF dead_count > 0 THEN
    next_status := 'dead';
  ELSE
    next_status := 'sent';
  END IF;

  UPDATE public.notification_outbox AS item
  SET status = next_status,
      sent_at = CASE WHEN next_status = 'sent' THEN now() ELSE NULL END,
      next_attempt_at = CASE WHEN next_status = 'pending' THEN greatest(retry_at, now()) ELSE item.next_attempt_at END,
      last_error = CASE
        WHEN next_status = 'sent' THEN NULL
        WHEN total_count = 0 THEN 'no_push_delivery_targets_materialized'
        WHEN dead_count > 0 THEN 'one_or_more_push_deliveries_failed_permanently'
        WHEN open_count > 0 THEN 'push_deliveries_pending_retry'
        ELSE item.last_error
      END,
      locked_until = NULL,
      lease_token = NULL,
      updated_at = now()
  WHERE item.id = p_outbox_id
  RETURNING * INTO outbox_row;

  RETURN outbox_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.notification_worker_vapid_material()
RETURNS TABLE (public_key text, private_key text)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = pg_catalog, vault
AS $$
  SELECT
    (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'notification_vapid_public_key'),
    (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'notification_vapid_private_key');
$$;

REVOKE ALL ON FUNCTION public.claim_push_notification_outbox(integer, integer)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_notification_push_deliveries(uuid, uuid, integer, integer)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finish_notification_push_delivery(uuid, uuid, boolean, boolean, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finish_push_notification_outbox(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notification_worker_vapid_material()
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.claim_push_notification_outbox(integer, integer)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_notification_push_deliveries(uuid, uuid, integer, integer)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_notification_push_delivery(uuid, uuid, boolean, boolean, text)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_push_notification_outbox(uuid, uuid)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.notification_worker_vapid_material()
  TO service_role;
