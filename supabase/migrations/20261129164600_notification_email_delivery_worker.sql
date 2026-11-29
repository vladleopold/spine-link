-- Issue #43: consent-bound email delivery receipts share the outbox lease with Web Push.
CREATE TABLE IF NOT EXISTS public.notification_email_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  outbox_id uuid NOT NULL REFERENCES public.notification_outbox(id) ON DELETE CASCADE,
  contact_id uuid NOT NULL REFERENCES public.notification_contacts(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sent', 'dead')),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  provider_message_id text,
  last_error text,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT notification_email_deliveries_outbox_id_contact_id_key UNIQUE (outbox_id, contact_id),
  CHECK (status <> 'sent' OR sent_at IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS notification_email_deliveries_pending_idx
  ON public.notification_email_deliveries (outbox_id, status)
  WHERE status = 'pending';

ALTER TABLE public.notification_email_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.notification_email_deliveries FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.notification_email_deliveries TO service_role;

CREATE OR REPLACE FUNCTION public.prepare_notification_email_deliveries(
  p_outbox_id uuid,
  p_lease_token uuid
)
RETURNS TABLE (
  delivery_id uuid,
  contact_id uuid,
  status text,
  email_ciphertext bytea
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_upload_id text;
  v_event_type text;
  v_consent_purpose text;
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

  INSERT INTO public.notification_email_deliveries (outbox_id, contact_id)
  SELECT p_outbox_id, contact.id
  FROM public.notification_contacts AS contact
  WHERE contact.upload_id = v_upload_id
    AND contact.consent_purpose = v_consent_purpose
    AND contact.status = 'verified'
    AND contact.revoked_at IS NULL
  ON CONFLICT ON CONSTRAINT notification_email_deliveries_outbox_id_contact_id_key
    DO NOTHING;

  RETURN QUERY
  SELECT delivery.id, delivery.contact_id, delivery.status,
         CASE WHEN delivery.status = 'pending' THEN contact.email_ciphertext ELSE NULL::bytea END
  FROM public.notification_email_deliveries AS delivery
  JOIN public.notification_contacts AS contact ON contact.id = delivery.contact_id
  WHERE delivery.outbox_id = p_outbox_id
  ORDER BY delivery.created_at, delivery.contact_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.notification_email_contact_is_eligible(
  p_outbox_id uuid,
  p_lease_token uuid,
  p_contact_id uuid
)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.notification_outbox AS item
    JOIN public.notification_email_deliveries AS delivery
      ON delivery.outbox_id = item.id
    JOIN public.notification_contacts AS contact
      ON contact.id = delivery.contact_id
    WHERE item.id = p_outbox_id
      AND item.status = 'processing'
      AND item.lease_token = p_lease_token
      AND item.locked_until > now()
      AND delivery.contact_id = p_contact_id
      AND delivery.status = 'pending'
      AND contact.status = 'verified'
      AND contact.revoked_at IS NULL
      AND contact.consent_purpose = CASE
        WHEN item.event_type = 'recovery_available' THEN 'recovery'
        ELSE 'upload_status'
      END
  );
$$;

CREATE OR REPLACE FUNCTION public.record_notification_email_result(
  p_outbox_id uuid,
  p_lease_token uuid,
  p_contact_id uuid,
  p_success boolean,
  p_permanent boolean,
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
  IF p_success IS NULL OR p_permanent IS NULL OR (p_success AND p_permanent) THEN
    RAISE EXCEPTION 'invalid email delivery result' USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.notification_outbox AS item
    WHERE item.id = p_outbox_id
      AND item.status = 'processing'
      AND item.lease_token = p_lease_token
      AND item.locked_until > now()
  ) THEN
    RAISE EXCEPTION 'outbox item is not leased or lease token is stale'
      USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.notification_email_deliveries AS delivery
  SET status = CASE WHEN p_success THEN 'sent' WHEN p_permanent THEN 'dead' ELSE 'pending' END,
      attempt_count = delivery.attempt_count + 1,
      provider_message_id = CASE WHEN p_success THEN left(p_provider_message_id, 500) ELSE delivery.provider_message_id END,
      last_error = CASE WHEN p_success THEN NULL ELSE left(coalesce(p_error, 'email delivery failed'), 2000) END,
      sent_at = CASE WHEN p_success THEN now() ELSE NULL END,
      updated_at = now()
  WHERE delivery.outbox_id = p_outbox_id
    AND delivery.contact_id = p_contact_id
    AND delivery.status = 'pending'
  RETURNING delivery.status INTO v_status;

  IF v_status IS NULL THEN
    RAISE EXCEPTION 'email delivery receipt is missing or already finalized'
      USING ERRCODE = 'P0002';
  END IF;

  RETURN v_status;
END;
$$;

REVOKE ALL ON FUNCTION public.prepare_notification_email_deliveries(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notification_email_contact_is_eligible(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_notification_email_result(uuid, uuid, uuid, boolean, boolean, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_notification_email_deliveries(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.notification_email_contact_is_eligible(uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_notification_email_result(uuid, uuid, uuid, boolean, boolean, text, text) TO service_role;


-- Never let a push-only path mark a shared event skipped while email receipts exist.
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
    SELECT 1 FROM public.notification_push_deliveries
    WHERE outbox_id = p_outbox_id
  ) OR EXISTS (
    SELECT 1 FROM public.notification_email_deliveries
    WHERE outbox_id = p_outbox_id
  ) THEN
    RAISE EXCEPTION 'cannot skip an outbox event with recipient receipts'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.notification_outbox
  SET status = 'skipped',
      sent_at = now(),
      provider_message_id = NULL,
      last_error = left(coalesce(p_reason, 'No consented recipients'), 500),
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


-- Keep AES-GCM email encryption isolated from the PGP key used for Web Push payloads.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM vault.secrets WHERE name = 'notification_email_encryption_key'
  ) THEN
    PERFORM vault.create_secret(
      encode(extensions.gen_random_bytes(32), 'hex'),
      'notification_email_encryption_key',
      'Dedicated AES-256-GCM key for notification contact email ciphertext'
    );
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.notification_consent_crypto_material()
RETURNS TABLE (encryption_key text, lookup_hmac_key text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, vault
AS $$
  SELECT
    (SELECT decrypted_secret FROM vault.decrypted_secrets
      WHERE name = 'notification_email_encryption_key' LIMIT 1),
    (SELECT decrypted_secret FROM vault.decrypted_secrets
      WHERE name = 'notification_lookup_hmac_key' LIMIT 1);
$$;

CREATE OR REPLACE FUNCTION public.notification_email_crypto_status()
RETURNS TABLE (email_encryption_key_configured boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, vault
AS $$
  SELECT EXISTS (
    SELECT 1 FROM vault.secrets WHERE name = 'notification_email_encryption_key'
  );
$$;

REVOKE ALL ON FUNCTION public.notification_consent_crypto_material()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.notification_consent_crypto_material()
  TO service_role;
REVOKE ALL ON FUNCTION public.notification_email_crypto_status()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.notification_email_crypto_status()
  TO service_role;


CREATE INDEX IF NOT EXISTS notification_email_deliveries_contact_idx
  ON public.notification_email_deliveries (contact_id, created_at DESC);

-- The outbox cannot be finalized as sent while either channel still has pending receipts.
CREATE OR REPLACE FUNCTION public.finish_notification_delivery(
  p_outbox_id uuid,
  p_lease_token uuid,
  p_success boolean,
  p_provider_message_id text DEFAULT NULL,
  p_error text DEFAULT NULL
)
RETURNS public.notification_outbox
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  result_row public.notification_outbox;
BEGIN
  IF p_success IS NULL THEN
    RAISE EXCEPTION 'delivery success flag is required' USING ERRCODE = '22023';
  END IF;

  IF p_success AND (
    EXISTS (
      SELECT 1 FROM public.notification_push_deliveries
      WHERE outbox_id = p_outbox_id AND status = 'pending'
    )
    OR EXISTS (
      SELECT 1 FROM public.notification_email_deliveries
      WHERE outbox_id = p_outbox_id AND status = 'pending'
    )
  ) THEN
    RAISE EXCEPTION 'cannot finalize outbox while recipient deliveries remain pending'
      USING ERRCODE = '55000';
  END IF;

  UPDATE public.notification_outbox
  SET status = CASE
        WHEN p_success THEN 'sent'
        WHEN attempt_count >= 12 THEN 'dead'
        ELSE 'pending'
      END,
      sent_at = CASE WHEN p_success THEN now() ELSE NULL END,
      provider_message_id = CASE
        WHEN p_success THEN left(p_provider_message_id, 500)
        ELSE provider_message_id
      END,
      last_error = CASE
        WHEN p_success THEN NULL
        ELSE left(coalesce(p_error, 'delivery failed'), 2000)
      END,
      next_attempt_at = CASE
        WHEN p_success OR attempt_count >= 12 THEN next_attempt_at
        ELSE now() + make_interval(secs => least(21600, (30 * power(2, least(attempt_count, 10)))::integer))
      END,
      locked_until = NULL,
      lease_token = NULL,
      updated_at = now()
  WHERE id = p_outbox_id
    AND status = 'processing'
    AND lease_token = p_lease_token
  RETURNING * INTO result_row;

  IF result_row.id IS NULL THEN
    RAISE EXCEPTION 'outbox item is not leased or lease token is stale' USING ERRCODE = 'P0002';
  END IF;
  RETURN result_row;
END;
$$;

REVOKE ALL ON FUNCTION public.finish_notification_delivery(uuid, uuid, boolean, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finish_notification_delivery(uuid, uuid, boolean, text, text)
  TO service_role;
