-- Issue #43: server-only consent lifecycle primitives.
-- The trusted application must encrypt the address, HMAC its normalized lookup
-- value, and SHA-256 hash a random verification token before calling registration.
-- Plain email addresses and plaintext verification tokens are never accepted here.

CREATE INDEX IF NOT EXISTS notification_push_contact_active_idx
  ON public.notification_push_subscriptions (contact_id)
  WHERE revoked_at IS NULL;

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
    OR p_consented_at > now() THEN
    RAISE EXCEPTION 'explicit, timestamped supported consent is required' USING ERRCODE = '22023';
  END IF;

  IF p_verification_token_hash IS NULL
    OR octet_length(p_verification_token_hash) <> 32
    OR p_verification_expires_at IS NULL
    OR p_verification_expires_at <= now()
    OR p_verification_expires_at > now() + interval '24 hours' THEN
    RAISE EXCEPTION 'a SHA-256 verification token hash with expiry within 24 hours is required'
      USING ERRCODE = '22023';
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
    now()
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
    updated_at = now()
  RETURNING id INTO result_id;

  RETURN result_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.verify_notification_contact(
  p_contact_id uuid,
  p_verification_token_hash bytea
)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH verified AS (
    UPDATE public.notification_contacts
    SET status = 'verified',
        verification_token_hash = NULL,
        verification_expires_at = NULL,
        verified_at = now(),
        revoked_at = NULL,
        updated_at = now()
    WHERE id = p_contact_id
      AND status = 'pending_verification'
      AND verification_token_hash = p_verification_token_hash
      AND octet_length(p_verification_token_hash) = 32
      AND verification_expires_at > now()
    RETURNING id
  )
  SELECT EXISTS (SELECT 1 FROM verified);
$$;

CREATE OR REPLACE FUNCTION public.revoke_notification_contact(
  p_contact_id uuid,
  p_upload_id text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  target_id uuid;
BEGIN
  UPDATE public.notification_contacts
  SET status = 'revoked',
      verification_token_hash = NULL,
      verification_expires_at = NULL,
      revoked_at = coalesce(revoked_at, now()),
      updated_at = now()
  WHERE id = p_contact_id
    AND upload_id = p_upload_id
  RETURNING id INTO target_id;

  IF target_id IS NULL THEN
    RETURN false;
  END IF;

  UPDATE public.notification_push_subscriptions
  SET revoked_at = coalesce(revoked_at, now())
  WHERE contact_id = target_id
    AND revoked_at IS NULL;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.register_notification_contact(text, bytea, text, text, timestamptz, bytea, timestamptz)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.verify_notification_contact(uuid, bytea)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.revoke_notification_contact(uuid, text)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.register_notification_contact(text, bytea, text, text, timestamptz, bytea, timestamptz)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.verify_notification_contact(uuid, bytea)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.revoke_notification_contact(uuid, text)
  TO service_role;
