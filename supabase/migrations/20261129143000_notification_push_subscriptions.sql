-- Issue #43: consent-based push subscriptions for anonymous uploads.
-- Browser subscriptions are encrypted in Vault-backed storage and indexed by
-- an HMAC of the endpoint. The recovery secret is verified by the trusted API
-- before this RPC is called; it is never stored in this table.

ALTER TABLE public.notification_push_subscriptions
  ADD COLUMN IF NOT EXISTS upload_id text,
  ADD COLUMN IF NOT EXISTS consent_purpose text,
  ADD COLUMN IF NOT EXISTS consented_at timestamptz;

UPDATE public.notification_push_subscriptions AS subscription
SET upload_id = contact.upload_id,
    consent_purpose = contact.consent_purpose,
    consented_at = contact.consented_at
FROM public.notification_contacts AS contact
WHERE subscription.contact_id = contact.id
  AND (subscription.upload_id IS NULL
    OR subscription.consent_purpose IS NULL
    OR subscription.consented_at IS NULL);

ALTER TABLE public.notification_push_subscriptions
  ALTER COLUMN contact_id DROP NOT NULL,
  ALTER COLUMN upload_id SET NOT NULL,
  ALTER COLUMN consent_purpose SET NOT NULL,
  ALTER COLUMN consented_at SET NOT NULL;

ALTER TABLE public.notification_push_subscriptions
  ADD CONSTRAINT notification_push_subscription_scope_check
  CHECK (contact_id IS NOT NULL OR upload_id IS NOT NULL);

ALTER TABLE public.notification_push_subscriptions
  ADD CONSTRAINT notification_push_consent_purpose_check
  CHECK (consent_purpose IS NULL OR consent_purpose IN ('upload_status', 'recovery'));

DROP INDEX IF EXISTS public.notification_push_active_endpoint_idx;

CREATE UNIQUE INDEX IF NOT EXISTS notification_push_upload_endpoint_active_idx
  ON public.notification_push_subscriptions (upload_id, endpoint_hash)
  WHERE revoked_at IS NULL AND upload_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS notification_push_upload_active_idx
  ON public.notification_push_subscriptions (upload_id, consent_purpose)
  WHERE revoked_at IS NULL AND upload_id IS NOT NULL;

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
  IF p_upload_ids IS NULL OR cardinality(p_upload_ids) < 1 OR cardinality(p_upload_ids) > 100 THEN
    RAISE EXCEPTION 'one to one hundred upload ids are required' USING ERRCODE = '22023';
  END IF;

  IF p_consent_purpose IS NULL OR p_consent_purpose NOT IN ('upload_status', 'recovery') THEN
    RAISE EXCEPTION 'unsupported push consent purpose' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_subscription) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'push subscription must be an object' USING ERRCODE = '22023';
  END IF;

  endpoint_value := p_subscription->>'endpoint';
  p256dh_value := p_subscription#>>'{keys,p256dh}';
  auth_value := p_subscription#>>'{keys,auth}';

  IF octet_length(p_subscription::text) > 8192 THEN
    RAISE EXCEPTION 'push subscription payload is too large' USING ERRCODE = '22023';
  END IF;

  IF endpoint_value IS NULL OR length(endpoint_value) > 2048
     OR endpoint_value !~ '^https://[^[:space:]]+
    RAISE EXCEPTION 'invalid Web Push subscription payload' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM unnest(p_upload_ids) AS ids(upload_id)
    WHERE nullif(trim(ids.upload_id), '') IS NULL
       OR length(trim(ids.upload_id)) > 220
       OR ids.upload_id ~ '[[:cntrl:]]'
  ) THEN
    RAISE EXCEPTION 'invalid upload id' USING ERRCODE = '22023';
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

CREATE OR REPLACE FUNCTION public.revoke_notification_push_subscriptions(
  p_upload_ids text[],
  p_endpoint text
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, vault, extensions, public
AS $$
DECLARE
  lookup_key text;
  endpoint_digest text;
  revoked_count integer := 0;
BEGIN
  IF p_upload_ids IS NULL OR cardinality(p_upload_ids) < 1 OR cardinality(p_upload_ids) > 100
     OR p_endpoint IS NULL OR length(p_endpoint) > 2048
     OR p_endpoint !~ '^https://[^[:space:]]+$' THEN
    RAISE EXCEPTION 'invalid push revocation request' USING ERRCODE = '22023';
  END IF;

  SELECT decrypted_secret INTO lookup_key
  FROM vault.decrypted_secrets
  WHERE name = 'notification_lookup_hmac_key'
  LIMIT 1;

  IF lookup_key IS NULL THEN
    RAISE EXCEPTION 'notification lookup key is unavailable' USING ERRCODE = '55000';
  END IF;

  endpoint_digest := encode(
    extensions.hmac(convert_to(p_endpoint, 'UTF8'), decode(lookup_key, 'hex'), 'sha256'),
    'hex'
  );

  UPDATE public.notification_push_subscriptions
  SET revoked_at = now()
  WHERE upload_id = ANY(p_upload_ids)
    AND endpoint_hash = endpoint_digest
    AND revoked_at IS NULL;

  GET DIAGNOSTICS revoked_count = ROW_COUNT;
  RETURN revoked_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_notification_vapid_public_key()
RETURNS text
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = pg_catalog, vault
AS $$
  SELECT decrypted_secret
  FROM vault.decrypted_secrets
  WHERE name = 'notification_vapid_public_key'
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.register_notification_push_subscriptions(text[], jsonb, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.revoke_notification_push_subscriptions(text[], text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_notification_vapid_public_key()
  FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.register_notification_push_subscriptions(text[], jsonb, text)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.revoke_notification_push_subscriptions(text[], text)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.get_notification_vapid_public_key()
  TO anon, authenticated;

     OR p256dh_value IS NULL OR p256dh_value !~ '^[A-Za-z0-9_-]{80,100}
    RAISE EXCEPTION 'invalid Web Push subscription payload' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM unnest(p_upload_ids) AS ids(upload_id)
    WHERE nullif(trim(ids.upload_id), '') IS NULL
       OR length(trim(ids.upload_id)) > 220
       OR ids.upload_id ~ '[[:cntrl:]]'
  ) THEN
    RAISE EXCEPTION 'invalid upload id' USING ERRCODE = '22023';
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

CREATE OR REPLACE FUNCTION public.revoke_notification_push_subscriptions(
  p_upload_ids text[],
  p_endpoint text
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, vault, extensions, public
AS $$
DECLARE
  lookup_key text;
  endpoint_digest text;
  revoked_count integer := 0;
BEGIN
  IF p_upload_ids IS NULL OR cardinality(p_upload_ids) < 1 OR cardinality(p_upload_ids) > 100
     OR p_endpoint IS NULL OR length(p_endpoint) > 2048
     OR p_endpoint !~ '^https://[^[:space:]]+$' THEN
    RAISE EXCEPTION 'invalid push revocation request' USING ERRCODE = '22023';
  END IF;

  SELECT decrypted_secret INTO lookup_key
  FROM vault.decrypted_secrets
  WHERE name = 'notification_lookup_hmac_key'
  LIMIT 1;

  IF lookup_key IS NULL THEN
    RAISE EXCEPTION 'notification lookup key is unavailable' USING ERRCODE = '55000';
  END IF;

  endpoint_digest := encode(
    extensions.hmac(convert_to(p_endpoint, 'UTF8'), decode(lookup_key, 'hex'), 'sha256'),
    'hex'
  );

  UPDATE public.notification_push_subscriptions
  SET revoked_at = now()
  WHERE upload_id = ANY(p_upload_ids)
    AND endpoint_hash = endpoint_digest
    AND revoked_at IS NULL;

  GET DIAGNOSTICS revoked_count = ROW_COUNT;
  RETURN revoked_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_notification_vapid_public_key()
RETURNS text
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = pg_catalog, vault
AS $$
  SELECT decrypted_secret
  FROM vault.decrypted_secrets
  WHERE name = 'notification_vapid_public_key'
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.register_notification_push_subscriptions(text[], jsonb, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.revoke_notification_push_subscriptions(text[], text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_notification_vapid_public_key()
  FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.register_notification_push_subscriptions(text[], jsonb, text)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.revoke_notification_push_subscriptions(text[], text)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.get_notification_vapid_public_key()
  TO anon, authenticated;

     OR auth_value IS NULL OR auth_value !~ '^[A-Za-z0-9_-]{16,32}
    RAISE EXCEPTION 'invalid Web Push subscription payload' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM unnest(p_upload_ids) AS ids(upload_id)
    WHERE nullif(trim(ids.upload_id), '') IS NULL
       OR length(trim(ids.upload_id)) > 220
       OR ids.upload_id ~ '[[:cntrl:]]'
  ) THEN
    RAISE EXCEPTION 'invalid upload id' USING ERRCODE = '22023';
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

CREATE OR REPLACE FUNCTION public.revoke_notification_push_subscriptions(
  p_upload_ids text[],
  p_endpoint text
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, vault, extensions, public
AS $$
DECLARE
  lookup_key text;
  endpoint_digest text;
  revoked_count integer := 0;
BEGIN
  IF p_upload_ids IS NULL OR cardinality(p_upload_ids) < 1 OR cardinality(p_upload_ids) > 100
     OR p_endpoint IS NULL OR length(p_endpoint) > 2048
     OR p_endpoint !~ '^https://[^[:space:]]+$' THEN
    RAISE EXCEPTION 'invalid push revocation request' USING ERRCODE = '22023';
  END IF;

  SELECT decrypted_secret INTO lookup_key
  FROM vault.decrypted_secrets
  WHERE name = 'notification_lookup_hmac_key'
  LIMIT 1;

  IF lookup_key IS NULL THEN
    RAISE EXCEPTION 'notification lookup key is unavailable' USING ERRCODE = '55000';
  END IF;

  endpoint_digest := encode(
    extensions.hmac(convert_to(p_endpoint, 'UTF8'), decode(lookup_key, 'hex'), 'sha256'),
    'hex'
  );

  UPDATE public.notification_push_subscriptions
  SET revoked_at = now()
  WHERE upload_id = ANY(p_upload_ids)
    AND endpoint_hash = endpoint_digest
    AND revoked_at IS NULL;

  GET DIAGNOSTICS revoked_count = ROW_COUNT;
  RETURN revoked_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_notification_vapid_public_key()
RETURNS text
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = pg_catalog, vault
AS $$
  SELECT decrypted_secret
  FROM vault.decrypted_secrets
  WHERE name = 'notification_vapid_public_key'
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.register_notification_push_subscriptions(text[], jsonb, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.revoke_notification_push_subscriptions(text[], text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_notification_vapid_public_key()
  FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.register_notification_push_subscriptions(text[], jsonb, text)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.revoke_notification_push_subscriptions(text[], text)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.get_notification_vapid_public_key()
  TO anon, authenticated;
 THEN
    RAISE EXCEPTION 'invalid Web Push subscription payload' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM unnest(p_upload_ids) AS ids(upload_id)
    WHERE nullif(trim(ids.upload_id), '') IS NULL
       OR length(trim(ids.upload_id)) > 220
       OR ids.upload_id ~ '[[:cntrl:]]'
  ) THEN
    RAISE EXCEPTION 'invalid upload id' USING ERRCODE = '22023';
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

CREATE OR REPLACE FUNCTION public.revoke_notification_push_subscriptions(
  p_upload_ids text[],
  p_endpoint text
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, vault, extensions, public
AS $$
DECLARE
  lookup_key text;
  endpoint_digest text;
  revoked_count integer := 0;
BEGIN
  IF p_upload_ids IS NULL OR cardinality(p_upload_ids) < 1 OR cardinality(p_upload_ids) > 100
     OR p_endpoint IS NULL OR length(p_endpoint) > 2048
     OR p_endpoint !~ '^https://[^[:space:]]+$' THEN
    RAISE EXCEPTION 'invalid push revocation request' USING ERRCODE = '22023';
  END IF;

  SELECT decrypted_secret INTO lookup_key
  FROM vault.decrypted_secrets
  WHERE name = 'notification_lookup_hmac_key'
  LIMIT 1;

  IF lookup_key IS NULL THEN
    RAISE EXCEPTION 'notification lookup key is unavailable' USING ERRCODE = '55000';
  END IF;

  endpoint_digest := encode(
    extensions.hmac(convert_to(p_endpoint, 'UTF8'), decode(lookup_key, 'hex'), 'sha256'),
    'hex'
  );

  UPDATE public.notification_push_subscriptions
  SET revoked_at = now()
  WHERE upload_id = ANY(p_upload_ids)
    AND endpoint_hash = endpoint_digest
    AND revoked_at IS NULL;

  GET DIAGNOSTICS revoked_count = ROW_COUNT;
  RETURN revoked_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_notification_vapid_public_key()
RETURNS text
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = pg_catalog, vault
AS $$
  SELECT decrypted_secret
  FROM vault.decrypted_secrets
  WHERE name = 'notification_vapid_public_key'
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.register_notification_push_subscriptions(text[], jsonb, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.revoke_notification_push_subscriptions(text[], text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_notification_vapid_public_key()
  FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.register_notification_push_subscriptions(text[], jsonb, text)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.revoke_notification_push_subscriptions(text[], text)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.get_notification_vapid_public_key()
  TO anon, authenticated;
