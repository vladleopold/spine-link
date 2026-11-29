-- Issue #43: durable, privacy-minimizing notification primitives.
-- Email addresses and push subscription payloads are encrypted by the trusted
-- server before insertion. This database never stores raw email or raw tokens.

CREATE TABLE IF NOT EXISTS public.notification_contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  upload_id text NOT NULL,
  email_ciphertext bytea NOT NULL,
  email_lookup_hmac text NOT NULL CHECK (email_lookup_hmac ~ '^[a-f0-9]{64}
  consent_purpose text NOT NULL CHECK (consent_purpose IN ('upload_status', 'recovery')),
  consented_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending_verification'
    CHECK (status IN ('pending_verification', 'verified', 'revoked')),
  verification_token_hash bytea,
  verification_expires_at timestamptz,
  verified_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT notification_contacts_verification_state CHECK (
    (status = 'pending_verification' AND verification_token_hash IS NOT NULL AND verification_expires_at IS NOT NULL AND verified_at IS NULL)
    OR (status = 'verified' AND verification_token_hash IS NULL AND verified_at IS NOT NULL AND revoked_at IS NULL)
    OR (status = 'revoked' AND revoked_at IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS notification_contacts_upload_idx
  ON public.notification_contacts (upload_id);
CREATE INDEX IF NOT EXISTS notification_contacts_lookup_idx
  ON public.notification_contacts (email_lookup_hmac);
CREATE UNIQUE INDEX IF NOT EXISTS notification_contacts_upload_consent_idx
  ON public.notification_contacts (upload_id, email_lookup_hmac, consent_purpose);

CREATE TABLE IF NOT EXISTS public.notification_push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id uuid NOT NULL REFERENCES public.notification_contacts(id) ON DELETE CASCADE,
  endpoint_hash text NOT NULL CHECK (endpoint_hash ~ '^[a-f0-9]{64}$'),
  subscription_ciphertext bytea NOT NULL,
  permission_granted_at timestamptz NOT NULL,
  subscribed_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS notification_push_active_endpoint_idx
  ON public.notification_push_subscriptions (endpoint_hash)
  WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS public.notification_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  upload_id text NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('upload_received', 'files_ready', 'recovery_available')),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload) = 'object'),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'sent', 'dead')),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  locked_until timestamptz,
  lease_token uuid,\n  lease_token uuid,
  last_error text,
  provider_message_id text,
  commit_receipt jsonb,
  committed_at timestamptz,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (upload_id, event_type),
  CONSTRAINT files_ready_requires_commit_receipt CHECK (
    event_type <> 'files_ready'
    OR (
      commit_receipt IS NOT NULL
      AND jsonb_typeof(commit_receipt) = 'object'
      AND length(trim(coalesce(commit_receipt->>'commit_sha', ''))) > 0
      AND length(trim(coalesce(commit_receipt->>'index_sha', ''))) > 0
      AND committed_at IS NOT NULL
    )
  ),
  CONSTRAINT sent_outbox_has_timestamp CHECK (status <> 'sent' OR sent_at IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS notification_outbox_due_idx
  ON public.notification_outbox (next_attempt_at, created_at)
  WHERE status IN ('pending', 'processing');

ALTER TABLE public.notification_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_outbox ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.notification_contacts FROM anon, authenticated;
REVOKE ALL ON TABLE public.notification_push_subscriptions FROM anon, authenticated;
REVOKE ALL ON TABLE public.notification_outbox FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.notification_contacts TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.notification_push_subscriptions TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.notification_outbox TO service_role;

-- The only enqueue path enforces the upload/index commit receipt for files_ready.
CREATE OR REPLACE FUNCTION public.enqueue_upload_notification(
  p_upload_id text,
  p_event_type text,
  p_payload jsonb DEFAULT '{}'::jsonb,
  p_commit_receipt jsonb DEFAULT NULL
)
RETURNS public.notification_outbox
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  result_row public.notification_outbox;
BEGIN
  IF nullif(trim(p_upload_id), '') IS NULL THEN
    RAISE EXCEPTION 'upload_id is required' USING ERRCODE = '22023';
  END IF;
  IF p_event_type NOT IN ('upload_received', 'files_ready', 'recovery_available') THEN
    RAISE EXCEPTION 'unsupported notification event' USING ERRCODE = '22023';
  END IF;
  IF p_event_type = 'files_ready' AND (
    jsonb_typeof(p_commit_receipt) IS DISTINCT FROM 'object'
    OR nullif(trim(p_commit_receipt->>'commit_sha'), '') IS NULL
    OR nullif(trim(p_commit_receipt->>'index_sha'), '') IS NULL
  ) THEN
    RAISE EXCEPTION 'files_ready requires a confirmed commit and index receipt' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.notification_outbox (
    upload_id, event_type, payload, commit_receipt, committed_at
  ) VALUES (
    trim(p_upload_id),
    p_event_type,
    coalesce(p_payload, '{}'::jsonb),
    CASE WHEN p_event_type = 'files_ready' THEN p_commit_receipt ELSE NULL END,
    CASE WHEN p_event_type = 'files_ready' THEN now() ELSE NULL END
  )
  ON CONFLICT (upload_id, event_type) DO NOTHING;

  SELECT * INTO result_row
  FROM public.notification_outbox
  WHERE upload_id = trim(p_upload_id) AND event_type = p_event_type;

  RETURN result_row;
END;
$$;

-- Claiming is atomic across workers; expired leases are eligible for retry.
CREATE OR REPLACE FUNCTION public.claim_notification_outbox(
  p_limit integer DEFAULT 20,
  p_lease_seconds integer DEFAULT 120
)
RETURNS SETOF public.notification_outbox
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH expired AS (
    UPDATE public.notification_outbox
    SET status = 'dead', locked_until = NULL, lease_token = NULL,
        last_error = coalesce(last_error, 'worker lease expired at retry limit'), updated_at = now()
    WHERE status = 'processing' AND locked_until < now() AND attempt_count >= 12
    RETURNING id
  ), candidates AS (
    SELECT id
    FROM public.notification_outbox
    WHERE (
      status = 'pending'
      OR (status = 'processing' AND locked_until < now())
    )
      AND next_attempt_at <= now()
      AND attempt_count < 12
      AND NOT EXISTS (SELECT 1 FROM expired WHERE expired.id = notification_outbox.id)
    ORDER BY next_attempt_at, created_at
    FOR UPDATE SKIP LOCKED
    LIMIT greatest(1, least(coalesce(p_limit, 20), 100))
  )
  UPDATE public.notification_outbox AS item
  SET status = 'processing',
      attempt_count = item.attempt_count + 1,
      locked_until = now() + make_interval(secs => greatest(30, least(coalesce(p_lease_seconds, 120), 900))),
      lease_token = gen_random_uuid(),
      updated_at = now()
  FROM candidates
  WHERE item.id = candidates.id
  RETURNING item.*;
$$;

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
  UPDATE public.notification_outbox
  SET status = CASE
        WHEN p_success THEN 'sent'
        WHEN attempt_count >= 12 THEN 'dead'
        ELSE 'pending'
      END,
      sent_at = CASE WHEN p_success THEN now() ELSE NULL END,
      provider_message_id = CASE WHEN p_success THEN left(p_provider_message_id, 500) ELSE provider_message_id END,
      last_error = CASE WHEN p_success THEN NULL ELSE left(coalesce(p_error, 'delivery failed'), 2000) END,
      next_attempt_at = CASE
        WHEN p_success OR attempt_count >= 12 THEN next_attempt_at
        ELSE now() + make_interval(secs => least(21600, (30 * power(2, least(attempt_count, 10)))::integer))
      END,
      locked_until = NULL,
      lease_token = NULL,
      updated_at = now()
  WHERE id = p_outbox_id AND status = 'processing' AND lease_token = p_lease_token
  RETURNING * INTO result_row;

  IF result_row.id IS NULL THEN
    RAISE EXCEPTION 'outbox item is not leased or does not exist' USING ERRCODE = 'P0002';
  END IF;
  RETURN result_row;
END;
$$;

REVOKE ALL ON FUNCTION public.enqueue_upload_notification(text, text, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_notification_outbox(integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finish_notification_delivery(uuid, uuid, boolean, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_upload_notification(text, text, jsonb, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_notification_outbox(integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_notification_delivery(uuid, uuid, boolean, text, text) TO service_role;
),\n  -- Must be HMAC-SHA-256 with a server-only key, never a plain email hash.
  consent_purpose text NOT NULL CHECK (consent_purpose IN ('upload_status', 'recovery')),
  consented_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending_verification'
    CHECK (status IN ('pending_verification', 'verified', 'revoked')),
  verification_token_hash bytea,
  verification_expires_at timestamptz,
  verified_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT notification_contacts_verification_state CHECK (
    (status = 'pending_verification' AND verification_token_hash IS NOT NULL AND verification_expires_at IS NOT NULL AND verified_at IS NULL)
    OR (status = 'verified' AND verification_token_hash IS NULL AND verified_at IS NOT NULL AND revoked_at IS NULL)
    OR (status = 'revoked' AND revoked_at IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS notification_contacts_upload_idx
  ON public.notification_contacts (upload_id);
CREATE INDEX IF NOT EXISTS notification_contacts_lookup_idx
  ON public.notification_contacts (email_lookup_hmac);
CREATE UNIQUE INDEX IF NOT EXISTS notification_contacts_upload_consent_idx
  ON public.notification_contacts (upload_id, email_lookup_hmac, consent_purpose);

CREATE TABLE IF NOT EXISTS public.notification_push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id uuid NOT NULL REFERENCES public.notification_contacts(id) ON DELETE CASCADE,
  endpoint_hash text NOT NULL CHECK (endpoint_hash ~ '^[a-f0-9]{64}$'),
  subscription_ciphertext bytea NOT NULL,
  permission_granted_at timestamptz NOT NULL,
  subscribed_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS notification_push_active_endpoint_idx
  ON public.notification_push_subscriptions (endpoint_hash)
  WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS public.notification_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  upload_id text NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('upload_received', 'files_ready', 'recovery_available')),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload) = 'object'),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'sent', 'dead')),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  locked_until timestamptz,
  last_error text,
  provider_message_id text,
  commit_receipt jsonb,
  committed_at timestamptz,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (upload_id, event_type),
  CONSTRAINT files_ready_requires_commit_receipt CHECK (
    event_type <> 'files_ready'
    OR (
      commit_receipt IS NOT NULL
      AND jsonb_typeof(commit_receipt) = 'object'
      AND length(trim(coalesce(commit_receipt->>'commit_sha', ''))) > 0
      AND length(trim(coalesce(commit_receipt->>'index_sha', ''))) > 0
      AND committed_at IS NOT NULL
    )
  ),
  CONSTRAINT sent_outbox_has_timestamp CHECK (status <> 'sent' OR sent_at IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS notification_outbox_due_idx
  ON public.notification_outbox (next_attempt_at, created_at)
  WHERE status IN ('pending', 'processing');

ALTER TABLE public.notification_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_outbox ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.notification_contacts FROM anon, authenticated;
REVOKE ALL ON TABLE public.notification_push_subscriptions FROM anon, authenticated;
REVOKE ALL ON TABLE public.notification_outbox FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.notification_contacts TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.notification_push_subscriptions TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.notification_outbox TO service_role;

-- The only enqueue path enforces the upload/index commit receipt for files_ready.
CREATE OR REPLACE FUNCTION public.enqueue_upload_notification(
  p_upload_id text,
  p_event_type text,
  p_payload jsonb DEFAULT '{}'::jsonb,
  p_commit_receipt jsonb DEFAULT NULL
)
RETURNS public.notification_outbox
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  result_row public.notification_outbox;
BEGIN
  IF nullif(trim(p_upload_id), '') IS NULL THEN
    RAISE EXCEPTION 'upload_id is required' USING ERRCODE = '22023';
  END IF;
  IF p_event_type NOT IN ('upload_received', 'files_ready', 'recovery_available') THEN
    RAISE EXCEPTION 'unsupported notification event' USING ERRCODE = '22023';
  END IF;
  IF p_event_type = 'files_ready' AND (
    jsonb_typeof(p_commit_receipt) IS DISTINCT FROM 'object'
    OR nullif(trim(p_commit_receipt->>'commit_sha'), '') IS NULL
    OR nullif(trim(p_commit_receipt->>'index_sha'), '') IS NULL
  ) THEN
    RAISE EXCEPTION 'files_ready requires a confirmed commit and index receipt' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.notification_outbox (
    upload_id, event_type, payload, commit_receipt, committed_at
  ) VALUES (
    trim(p_upload_id),
    p_event_type,
    coalesce(p_payload, '{}'::jsonb),
    CASE WHEN p_event_type = 'files_ready' THEN p_commit_receipt ELSE NULL END,
    CASE WHEN p_event_type = 'files_ready' THEN now() ELSE NULL END
  )
  ON CONFLICT (upload_id, event_type) DO NOTHING;

  SELECT * INTO result_row
  FROM public.notification_outbox
  WHERE upload_id = trim(p_upload_id) AND event_type = p_event_type;

  RETURN result_row;
END;
$$;

-- Claiming is atomic across workers; expired leases are eligible for retry.
CREATE OR REPLACE FUNCTION public.claim_notification_outbox(
  p_limit integer DEFAULT 20,
  p_lease_seconds integer DEFAULT 120
)
RETURNS SETOF public.notification_outbox
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH candidates AS (
    SELECT id
    FROM public.notification_outbox
    WHERE (
      status = 'pending'
      OR (status = 'processing' AND locked_until < now())
    )
      AND next_attempt_at <= now()
      AND attempt_count < 12
    ORDER BY next_attempt_at, created_at
    FOR UPDATE SKIP LOCKED
    LIMIT greatest(1, least(coalesce(p_limit, 20), 100))
  )
  UPDATE public.notification_outbox AS item
  SET status = 'processing',
      attempt_count = item.attempt_count + 1,
      locked_until = now() + make_interval(secs => greatest(30, least(coalesce(p_lease_seconds, 120), 900))),
      updated_at = now()
  FROM candidates
  WHERE item.id = candidates.id
  RETURNING item.*;
$$;

CREATE OR REPLACE FUNCTION public.finish_notification_delivery(
  p_outbox_id uuid,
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
  UPDATE public.notification_outbox
  SET status = CASE
        WHEN p_success THEN 'sent'
        WHEN attempt_count >= 12 THEN 'dead'
        ELSE 'pending'
      END,
      sent_at = CASE WHEN p_success THEN now() ELSE NULL END,
      provider_message_id = CASE WHEN p_success THEN left(p_provider_message_id, 500) ELSE provider_message_id END,
      last_error = CASE WHEN p_success THEN NULL ELSE left(coalesce(p_error, 'delivery failed'), 2000) END,
      next_attempt_at = CASE
        WHEN p_success OR attempt_count >= 12 THEN next_attempt_at
        ELSE now() + make_interval(secs => least(21600, (30 * power(2, least(attempt_count, 10)))::integer))
      END,
      locked_until = NULL,
      updated_at = now()
  WHERE id = p_outbox_id AND status = 'processing'
  RETURNING * INTO result_row;

  IF result_row.id IS NULL THEN
    RAISE EXCEPTION 'outbox item is not leased or does not exist' USING ERRCODE = 'P0002';
  END IF;
  RETURN result_row;
END;
$$;

REVOKE ALL ON FUNCTION public.enqueue_upload_notification(text, text, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_notification_outbox(integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finish_notification_delivery(uuid, uuid, boolean, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_upload_notification(text, text, jsonb, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_notification_outbox(integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_notification_delivery(uuid, boolean, text, text) TO service_role;
