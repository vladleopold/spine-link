import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });

type ServerKey = {
  key: string;
  legacyJwt: boolean;
};

function getServerKey(): ServerKey | null {
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
    const current = String(keys.default || "").trim();
    if (current) return { key: current, legacyJwt: false };
  } catch {
    // Fall back to the legacy JWT key only when the named secret-key map
    // is unavailable in this Edge Function runtime.
  }

  const legacy = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "").trim();
  return legacy ? { key: legacy, legacyJwt: true } : null;
}

Deno.serve(async (request: Request) => {
  if (request.method !== "POST") {
    return json({ error: { code: "METHOD_NOT_ALLOWED" } }, 405);
  }

  const workerToken = request.headers.get("x-notification-worker-token") || "";
  if (!/^[a-f0-9]{64}$/.test(workerToken)) {
    return json({ error: { code: "UNAUTHORIZED" } }, 401);
  }

  let supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  while (supabaseUrl.endsWith("/")) supabaseUrl = supabaseUrl.slice(0, -1);
  const serverKey = getServerKey();
  if (!supabaseUrl || !serverKey) {
    return json({ error: { code: "SERVER_CONFIGURATION_UNAVAILABLE" } }, 503);
  }

  const authHeaders: Record<string, string> = {
    apikey: serverKey.key,
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  if (serverKey.legacyJwt) {
    authHeaders.Authorization = "Bearer " + serverKey.key;
  }

  let authResponse: Response;
  try {
    authResponse = await fetch(
      supabaseUrl + "/rest/v1/rpc/verify_notification_worker_token",
      {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ p_token: workerToken }),
      },
    );
  } catch {
    return json({ error: { code: "AUTHORIZATION_CHECK_UNAVAILABLE" } }, 503);
  }

  if (!authResponse.ok) {
    return json({ error: { code: "AUTHORIZATION_CHECK_UNAVAILABLE" } }, 503);
  }

  const authorized = await authResponse.json().catch(() => false);
  if (authorized !== true) {
    return json({ error: { code: "UNAUTHORIZED" } }, 401);
  }

  let cryptoResponse: Response;
  try {
    cryptoResponse = await fetch(
      supabaseUrl + "/rest/v1/rpc/notification_worker_crypto_status",
      { method: "POST", headers: authHeaders, body: "{}" },
    );
  } catch {
    return json({ error: { code: "CRYPTO_STATUS_UNAVAILABLE" } }, 503);
  }

  if (!cryptoResponse.ok) {
    return json({ error: { code: "CRYPTO_STATUS_UNAVAILABLE" } }, 503);
  }
  const cryptoRows = await cryptoResponse.json().catch(() => null);
  const cryptoStatus = Array.isArray(cryptoRows) ? cryptoRows[0] : cryptoRows;
  if (!cryptoStatus || typeof cryptoStatus !== "object") {
    return json({ error: { code: "CRYPTO_STATUS_INVALID" } }, 503);
  }

  const encryptionConfigured = cryptoStatus.encryption_key_configured === true;
  const lookupHmacConfigured = cryptoStatus.lookup_hmac_key_configured === true;
  const vapidPublicConfigured = cryptoStatus.vapid_public_key_configured === true;
  const vapidPrivateConfigured = cryptoStatus.vapid_private_key_configured === true;

  let emailCryptoResponse: Response;
  try {
    emailCryptoResponse = await fetch(
      supabaseUrl + "/rest/v1/rpc/notification_email_crypto_status",
      { method: "POST", headers: authHeaders, body: "{}" },
    );
  } catch {
    return json({ error: { code: "EMAIL_CRYPTO_STATUS_UNAVAILABLE" } }, 503);
  }
  if (!emailCryptoResponse.ok) {
    return json({ error: { code: "EMAIL_CRYPTO_STATUS_UNAVAILABLE" } }, 503);
  }
  const emailCryptoRows = await emailCryptoResponse.json().catch(() => null);
  const emailCryptoStatus = Array.isArray(emailCryptoRows) ? emailCryptoRows[0] : emailCryptoRows;
  if (!emailCryptoStatus || typeof emailCryptoStatus !== "object") {
    return json({ error: { code: "EMAIL_CRYPTO_STATUS_INVALID" } }, 503);
  }
  const emailEncryptionConfigured = emailCryptoStatus.email_encryption_key_configured === true;

  const resendKey = (Deno.env.get("RESEND_API_KEY") || "").trim();
  const fromAddress = (Deno.env.get("NOTIFICATION_FROM_EMAIL") || "").trim();
  const vapidSubject = (Deno.env.get("VAPID_SUBJECT") || "https://spine-link.vercel.app").trim();

  const emailProviderConfigured = Boolean(resendKey && fromAddress && emailEncryptionConfigured);
  const webPushKeysConfigured = Boolean(
    vapidPublicConfigured && vapidPrivateConfigured && vapidSubject && encryptionConfigured,
  );

  let runtimeResponse: Response;
  try {
    runtimeResponse = await fetch(
      supabaseUrl + "/rest/v1/rpc/notification_worker_runtime_status",
      { method: "POST", headers: authHeaders, body: "{}" },
    );
  } catch {
    return json({ error: { code: "WORKER_RUNTIME_STATUS_UNAVAILABLE" } }, 503);
  }
  if (!runtimeResponse.ok) {
    return json({ error: { code: "WORKER_RUNTIME_STATUS_UNAVAILABLE" } }, 503);
  }
  const runtimeRows = await runtimeResponse.json().catch(() => null);
  const runtimeStatus = Array.isArray(runtimeRows) ? runtimeRows[0] : runtimeRows;
  if (!runtimeStatus || typeof runtimeStatus !== "object") {
    return json({ error: { code: "WORKER_RUNTIME_STATUS_INVALID" } }, 503);
  }

  const workerScheduled = runtimeStatus.worker_scheduled === true;
  const pushReady = webPushKeysConfigured && workerScheduled;

  // Readiness is reported separately by delivery channel.
  return json({
    ok: true,
    authenticated: true,
    crypto: {
      encryptionKeyConfigured: encryptionConfigured,
      lookupHmacKeyConfigured: lookupHmacConfigured,
      emailEncryptionKeyConfigured: emailEncryptionConfigured,
    },
    delivery: {
      push: {
        keysConfigured: webPushKeysConfigured,
        workerImplemented: true,
        scheduled: workerScheduled,
        ready: pushReady,
      },
      email: {
        apiKeyConfigured: Boolean(resendKey),
        fromAddressConfigured: Boolean(fromAddress),
        providerConfigured: emailProviderConfigured,
        workerImplemented: true,
        scheduled: workerScheduled,
        ready: emailProviderConfigured && emailEncryptionConfigured && lookupHmacConfigured && workerScheduled,
      },
    },
  });
});
