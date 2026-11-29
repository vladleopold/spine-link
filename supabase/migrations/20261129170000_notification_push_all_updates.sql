-- Reconcile the anonymous Push UI's explicit "all_updates" consent scope.
-- Earlier deployed API/client versions already emit this value, so the database
-- contract must accept it while preserving the service-role-only write boundary.

ALTER TABLE public.notification_push_subscriptions
  DROP CONSTRAINT IF EXISTS notification_push_consent_purpose_check;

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

  SELECT decrypted_secret
  INTO encryption_key
  FROM vault.decrypted_secrets
  WHERE name = 'notification_encryption_key'
  LIMIT 1;

  SELECT decrypted_secret
  INTO lookup_key
  FROM vault.decrypted_secrets
  WHERE name = 'notification_lookup_hmac_key'
  LIMIT 1;

  IF encryption_key IS NULL OR lookup_key IS NULL THEN
    RAISE EXCEPTION 'notification cryptographic keys are unavailable'
      USING ERRCODE = '55000';
  END IF;

  endpoint_digest := encode(
    extensions.hmac(
      convert_to(endpoint_value, 'UTF8'),
      decode(lookup_key, 'hex'),
      'sha256'
    ),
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
