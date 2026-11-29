-- Issue #43: per-recipient idempotent Web Push delivery receipts and worker RPCs.

ALTER TABLE public.notification_outbox
  DROP CONSTRAINT notification_outbox_status_check;

ALTER TABLE public.notification_outbox
  ADD CONSTRAINT notification_outbox_status_check
  CHECK (status IN ('pending', 'processing', 'sent', 'dead', 'skipped'));

ALTER TABLE public.notification_outbox
  ADD CONSTRAINT skipped_outbox_has_timestamp
  CHECK (status <> 'skipped' OR sent_at IS NOT NULL);

CREATE TABLE IF NOT EXISTS public.notification_push_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  outbox_id uuid NOT NULL REFERENCES public.notification_outbox(id) ON DELETE CASCADE,
  subscription_id uuid NOT NULL REFERENCES public.notification_push_subscriptions(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sent', 'dead')),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  provider_message_id text,
  last_error text,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (outbox_id, subscription_id),
  CHECK (status <> 'sent' OR sent_at IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS notification_push_deliveries_pending_idx
  ON public.notification_push_deliveries (outbox_id, status)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS notification_push_deliveries_subscription_idx
  ON public.notification_push_deliveries (subscription_id, created_at DESC);

ALTER TABLE public.notification_push_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.notification_push_deliveries FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.notification_push_deliveries TO service_role;

-- The push-only worker must not consume a notification that still has a
-- verified email recipient. Keep those rows available to a future email-aware
-- worker; only events with no verified email recipient can be marked skipped
-- or completed by this channel-specific worker.
CREATE OR REPLACE FUNCTION public.claim_push_notification_outbox(
  p_limit integer DEFAULT 10,
  p_lease_seconds integer DEFAULT 300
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
        last_error = coalesce(last_error, 'worker lease expired at retry limit'),
        updated_at = now()
    WHERE status = 'processing'
      AND locked_until < now()
      AND attempt_count >= 12
      AND NOT EXISTS (
        SELECT 1
        FROM public.notification_contacts AS contact
        JOIN public.notification_outbox AS item
          ON item.upload_id = contact.upload_id
        WHERE item.id = notification_outbox.id
          AND contact.status = 'verified'
          AND contact.consent_purpose = CASE
            WHEN item.event_type = 'recovery_available' THEN 'recovery'
            ELSE 'upload_status'
          END
      )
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
      AND item.attempt_count < 12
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
      locked_until = now() + make_interval(secs => greatest(60, least(coalesce(p_lease_seconds, 300), 900))),
      lease_token = gen_random_uuid(),
      updated_at = now()
  FROM candidates
  WHERE item.id = candidates.id
  RETURNING item.*;
$$;

REVOKE ALL ON FUNCTION public.claim_push_notification_outbox(integer, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_push_notification_outbox(integer, integer)
  TO service_role;

CREATE OR REPLACE FUNCTION public.get_notification_vapid_credentials()
RETURNS TABLE (
  public_key text,
  private_key text,
  subject text
)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = pg_catalog, vault
AS $$
  SELECT
    (SELECT decrypted_secret FROM vault.decrypted_secrets
      WHERE name = 'notification_vapid_public_key' LIMIT 1),
    (SELECT decrypted_secret FROM vault.decrypted_secrets
      WHERE name = 'notification_vapid_private_key' LIMIT 1),
    'https://spine-link.vercel.app'::text;
$$;

REVOKE ALL ON FUNCTION public.get_notification_vapid_credentials()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_notification_vapid_credentials()
  TO service_role;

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
  ON CONFLICT (outbox_id, subscription_id) DO NOTHING;

  IF EXISTS (
    SELECT 1
    FROM public.notification_push_deliveries AS delivery
    WHERE delivery.outbox_id = p_outbox_id
      AND delivery.status = 'pending'
      AND delivery.next_attempt_at <= now()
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
    CASE
      WHEN delivery.status = 'pending' AND delivery.next_attempt_at > now() THEN 'retry_wait'
      ELSE delivery.status
    END,
    CASE
      WHEN delivery.status = 'pending' AND delivery.next_attempt_at <= now() THEN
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

CREATE OR REPLACE FUNCTION public.record_notification_push_result(
  p_outbox_id uuid,
  p_lease_token uuid,
  p_subscription_id uuid,
  p_success boolean,
  p_permanent boolean,
  p_revoke_subscription boolean,
  p_provider_message_id text,
  p_error text
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_status text;
BEGIN
  IF p_success IS NULL OR p_permanent IS NULL OR p_revoke_subscription IS NULL
     OR (p_success AND p_permanent)
     OR (p_revoke_subscription AND (p_success OR NOT p_permanent)) THEN
    RAISE EXCEPTION 'invalid push delivery result'
      USING ERRCODE = '22023';
  END IF;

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

  UPDATE public.notification_push_deliveries AS delivery
  SET status = CASE
        WHEN p_success THEN 'sent'
        WHEN p_permanent THEN 'dead'
        ELSE 'pending'
      END,
      attempt_count = delivery.attempt_count + 1,
      provider_message_id = CASE
        WHEN p_success THEN left(p_provider_message_id, 500)
        ELSE delivery.provider_message_id
      END,
      last_error = CASE
        WHEN p_success THEN NULL
        ELSE left(coalesce(p_error, 'push delivery failed'), 2000)
      END,
      next_attempt_at = CASE
        WHEN p_success OR p_permanent THEN delivery.next_attempt_at
        ELSE now() + make_interval(secs => least(21600, (30 * power(2, least(delivery.attempt_count, 10)))::integer))
      END,
      sent_at = CASE WHEN p_success THEN now() ELSE NULL END,
      updated_at = now()
  WHERE delivery.outbox_id = p_outbox_id
    AND delivery.subscription_id = p_subscription_id
    AND delivery.status = 'pending'
  RETURNING delivery.status INTO v_status;

  IF v_status IS NULL THEN
    RAISE EXCEPTION 'push delivery receipt is missing or already finalized'
      USING ERRCODE = 'P0002';
  END IF;

  IF p_revoke_subscription THEN
    UPDATE public.notification_push_subscriptions
    SET revoked_at = now()
    WHERE id = p_subscription_id
      AND revoked_at IS NULL;
  END IF;

  RETURN v_status;
END;
$$;

REVOKE ALL ON FUNCTION public.record_notification_push_result(uuid, uuid, uuid, boolean, boolean, boolean, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_notification_push_result(uuid, uuid, uuid, boolean, boolean, boolean, text, text)
  TO service_role;

CREATE OR REPLACE FUNCTION public.skip_notification_push_delivery(
  p_outbox_id uuid,
  p_lease_token uuid,
  p_reason text
)
RETURNS public.notification_outbox
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  result_row public.notification_outbox;
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.notification_push_deliveries
    WHERE outbox_id = p_outbox_id
  ) THEN
    RAISE EXCEPTION 'cannot skip an outbox event with recipient receipts'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.notification_outbox
  SET status = 'skipped',
      sent_at = now(),
      provider_message_id = NULL,
      last_error = left(coalesce(p_reason, 'No consented push recipients'), 500),
      locked_until = NULL,
      lease_token = NULL,
      updated_at = now()
  WHERE id = p_outbox_id
    AND status = 'processing'
    AND lease_token = p_lease_token
    AND locked_until > now()
  RETURNING * INTO result_row;

  IF result_row.id IS NULL THEN
    RAISE EXCEPTION 'outbox item is not leased or lease token is stale'
      USING ERRCODE = 'P0002';
  END IF;

  RETURN result_row;
END;
$$;

REVOKE ALL ON FUNCTION public.skip_notification_push_delivery(uuid, uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.skip_notification_push_delivery(uuid, uuid, text)
  TO service_role;


-- One explicit opt-in covers both upload-status and recovery events.
ALTER TABLE public.notification_push_subscriptions
  DROP CONSTRAINT notification_push_consent_purpose_check;
ALTER TABLE public.notification_push_subscriptions
  ADD CONSTRAINT notification_push_consent_purpose_check
  CHECK (consent_purpose IN ('upload_status', 'recovery', 'all_updates'));

CREATE OR REPLACE FUNCTION public.register_notification_push_subscriptions(
  p_upload_ids text[],
  p_subscription jsonb,
  p_consent_purpose text
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, vault, extensions, public
AS $$
DECLARE
  endpoint_value text;
  p256dh_value text;
  auth_value text;
  encryption_key text;
  lookup_key text;
  endpoint_digest text;
  encrypted_subscription bytea;
  registered_count integer := 0;
BEGIN
  IF p_upload_ids IS NULL
     OR cardinality(p_upload_ids) < 1
     OR cardinality(p_upload_ids) > 100 THEN
    RAISE EXCEPTION 'one to one hundred upload ids are required'
      USING ERRCODE = '22023';
  END IF;

  IF p_consent_purpose IS NULL
     OR p_consent_purpose NOT IN ('upload_status', 'recovery', 'all_updates') THEN
    RAISE EXCEPTION 'unsupported push consent purpose'
      USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_subscription) IS DISTINCT FROM 'object'
     OR octet_length(p_subscription::text) > 8192 THEN
    RAISE EXCEPTION 'invalid or oversized Web Push subscription'
      USING ERRCODE = '22023';
  END IF;

  endpoint_value := p_subscription->>'endpoint';
  p256dh_value := p_subscription#>>'{keys,p256dh}';
  auth_value := p_subscription#>>'{keys,auth}';

  IF endpoint_value IS NULL
     OR length(endpoint_value) > 2048
     OR endpoint_value !~ '^https://[^[:space:]]+$'
     OR p256dh_value IS NULL
     OR p256dh_value !~ '^[A-Za-z0-9_-]{80,100}$'
     OR auth_value IS NULL
     OR auth_value !~ '^[A-Za-z0-9_-]{16,32}$' THEN
    RAISE EXCEPTION 'invalid Web Push subscription payload'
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

  SELECT decrypted_secret INTO encryption_key
  FROM vault.decrypted_secrets
  WHERE name = 'notification_encryption_key'
  LIMIT 1;

  SELECT decrypted_secret INTO lookup_key
  FROM vault.decrypted_secrets
  WHERE name = 'notification_lookup_hmac_key'
  LIMIT 1;

  IF encryption_key IS NULL OR lookup_key IS NULL THEN
    RAISE EXCEPTION 'notification cryptographic keys are unavailable'
      USING ERRCODE = '55000';
  END IF;

  endpoint_digest := encode(
    extensions.hmac(convert_to(endpoint_value, 'UTF8'), decode(lookup_key, 'hex'), 'sha256'),
    'hex'
  );
  encrypted_subscription := extensions.pgp_sym_encrypt(
    p_subscription::text,
    encryption_key,
    'cipher-algo=aes256'
  );

  INSERT INTO public.notification_push_subscriptions (
    upload_id,
    contact_id,
    endpoint_hash,
    subscription_ciphertext,
    permission_granted_at,
    consent_purpose,
    consented_at
  )
  SELECT DISTINCT
    trim(ids.upload_id),
    NULL,
    endpoint_digest,
    encrypted_subscription,
    now(),
    p_consent_purpose,
    now()
  FROM unnest(p_upload_ids) AS ids(upload_id)
  ON CONFLICT (upload_id, endpoint_hash)
    WHERE revoked_at IS NULL AND upload_id IS NOT NULL
  DO UPDATE SET
    subscription_ciphertext = EXCLUDED.subscription_ciphertext,
    permission_granted_at = EXCLUDED.permission_granted_at,
    consent_purpose = EXCLUDED.consent_purpose,
    consented_at = EXCLUDED.consented_at;

  GET DIAGNOSTICS registered_count = ROW_COUNT;
  RETURN registered_count;
END;
$$;

REVOKE ALL ON FUNCTION public.register_notification_push_subscriptions(text[], jsonb, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_notification_push_subscriptions(text[], jsonb, text)
  TO service_role;
