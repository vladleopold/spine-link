-- Rate-limit verification mail by a keyed email digest. Never persist the address,
-- IP address, user agent, or browser fingerprint in this table.
CREATE TABLE IF NOT EXISTS public.notification_verification_limits (
  email_lookup_hmac text PRIMARY KEY
    CHECK (email_lookup_hmac ~ '^[a-f0-9]{64}$'),
  window_started_at timestamptz NOT NULL DEFAULT now(),
  last_sent_at timestamptz,
  send_count integer NOT NULL DEFAULT 0 CHECK (send_count >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS notification_verification_limits_expiry_idx
  ON public.notification_verification_limits (window_started_at);

ALTER TABLE public.notification_verification_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.notification_verification_limits FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.notification_verification_limits TO service_role;

DO $
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM cron.job
    WHERE jobname = 'notification-verification-limits-cleanup'
  ) THEN
    PERFORM cron.schedule(
      'notification-verification-limits-cleanup',
      '17 3 * * *',
      $job$DELETE FROM public.notification_verification_limits
            WHERE window_started_at < now() - interval '24 hours'$job$
    );
  END IF;
END;
$;

CREATE OR REPLACE FUNCTION public.register_notification_contact(
  p_upload_id text,
  p_email_ciphertext bytea,
  p_email_lookup_hmac text,
  p_consent_purpose text,
  p_consented_at timestamptz,
  p_verification_token_hash bytea,
  p_verification_expires_at timestamptz
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  result_id uuid;
  rate_limit_key text;
  now_at timestamptz := clock_timestamp();
BEGIN
  IF nullif(trim(p_upload_id), '') IS NULL
    OR length(p_upload_id) > 220
    OR p_upload_id ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'valid upload_id is required' USING ERRCODE = '22023';
  END IF;

  IF p_email_ciphertext IS NULL OR octet_length(p_email_ciphertext) = 0 THEN
    RAISE EXCEPTION 'encrypted email is required' USING ERRCODE = '22023';
  END IF;

  IF p_email_lookup_hmac IS NULL
    OR p_email_lookup_hmac !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'email lookup HMAC must be lowercase SHA-256 hex' USING ERRCODE = '22023';
  END IF;

  IF p_consent_purpose IS NULL
    OR p_consent_purpose NOT IN ('upload_status', 'recovery')
    OR p_consented_at IS NULL
    OR p_consented_at > now_at THEN
    RAISE EXCEPTION 'explicit, timestamped supported consent is required' USING ERRCODE = '22023';
  END IF;

  IF p_verification_token_hash IS NULL
    OR octet_length(p_verification_token_hash) <> 32
    OR p_verification_expires_at IS NULL
    OR p_verification_expires_at <= now_at
    OR p_verification_expires_at > now_at + interval '24 hours' THEN
    RAISE EXCEPTION 'a SHA-256 verification token hash with expiry within 24 hours is required'
      USING ERRCODE = '22023';
  END IF;

  -- Do not send another verification message to an address that is already
  -- verified for this upload and purpose.
  SELECT id
    INTO result_id
  FROM public.notification_contacts
  WHERE upload_id = trim(p_upload_id)
    AND email_lookup_hmac = p_email_lookup_hmac
    AND consent_purpose = p_consent_purpose
    AND status = 'verified'
  LIMIT 1;

  IF result_id IS NOT NULL THEN
    RETURN result_id;
  END IF;

  -- One message per minute and at most three messages in any rolling hour per
  -- normalized email HMAC. ON CONFLICT serializes concurrent attempts.
  INSERT INTO public.notification_verification_limits AS current_limit (
    email_lookup_hmac,
    window_started_at,
    last_sent_at,
    send_count,
    updated_at
  ) VALUES (
    p_email_lookup_hmac,
    now_at,
    now_at,
    1,
    now_at
  )
  ON CONFLICT (email_lookup_hmac)
  DO UPDATE SET
    window_started_at = CASE
      WHEN current_limit.window_started_at <= now_at - interval '1 hour' THEN now_at
      ELSE current_limit.window_started_at
    END,
    send_count = CASE
      WHEN current_limit.window_started_at <= now_at - interval '1 hour' THEN 1
      ELSE current_limit.send_count + 1
    END,
    last_sent_at = now_at,
    updated_at = now_at
  WHERE (current_limit.last_sent_at IS NULL
         OR current_limit.last_sent_at <= now_at - interval '1 minute')
    AND (current_limit.window_started_at <= now_at - interval '1 hour'
         OR current_limit.send_count < 3)
  RETURNING email_lookup_hmac INTO rate_limit_key;

  IF rate_limit_key IS NULL THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.notification_contacts AS current_contact (
    upload_id,
    email_ciphertext,
    email_lookup_hmac,
    consent_purpose,
    consented_at,
    status,
    verification_token_hash,
    verification_expires_at,
    verified_at,
    revoked_at,
    updated_at
  ) VALUES (
    trim(p_upload_id),
    p_email_ciphertext,
    p_email_lookup_hmac,
    p_consent_purpose,
    p_consented_at,
    'pending_verification',
    p_verification_token_hash,
    p_verification_expires_at,
    NULL,
    NULL,
    now_at
  )
  ON CONFLICT (upload_id, email_lookup_hmac, consent_purpose)
  DO UPDATE SET
    email_ciphertext = EXCLUDED.email_ciphertext,
    consented_at = EXCLUDED.consented_at,
    status = CASE
      WHEN current_contact.status = 'verified' THEN 'verified'
      ELSE 'pending_verification'
    END,
    verification_token_hash = CASE
      WHEN current_contact.status = 'verified' THEN NULL
      ELSE EXCLUDED.verification_token_hash
    END,
    verification_expires_at = CASE
      WHEN current_contact.status = 'verified' THEN NULL
      ELSE EXCLUDED.verification_expires_at
    END,
    verified_at = CASE
      WHEN current_contact.status = 'verified' THEN current_contact.verified_at
      ELSE NULL
    END,
    revoked_at = NULL,
    updated_at = now_at
  RETURNING id INTO result_id;

  RETURN result_id;
END;
$$;

REVOKE ALL ON FUNCTION public.register_notification_contact(text, bytea, text, text, timestamptz, bytea, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_notification_contact(text, bytea, text, text, timestamptz, bytea, timestamptz)
  TO service_role;
