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

  const supabaseUrl = (Deno.env.get("SUPABASE_URL") || "").replace(/\/+$/, "");
  const serverKey = getServerKey();
  if (!supabaseUrl || !serverKey) {
    return json({ error: { code: "SERVER_CONFIGURATION_UNAVAILABLE" } }, 503);
  }

  const authHeaders: Record<string, string> = {
    apikey: serverKey.key,
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  // Legacy service-role keys are JWTs and must also populate Authorization.
  // Current sb_secret_* API keys belong only in apikey; Bearer would be parsed
  // as a JWT and rejected by the Supabase gateway.
  if (serverKey.legacyJwt) {
    authHeaders.Authorization = `Bearer ${serverKey.key}`;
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

  const resendKey = (Deno.env.get("RESEND_API_KEY") || "").trim();
  const fromAddress = (Deno.env.get("NOTIFICATION_FROM_EMAIL") || "").trim();
  const encryptionKey = (Deno.env.get("NOTIFICATION_ENCRYPTION_KEY") || "").trim();

  const vapidPublicKey = (Deno.env.get("VAPID_PUBLIC_KEY") || "").trim();
  const vapidPrivateKey = (Deno.env.get("VAPID_PRIVATE_KEY") || "").trim();
  const vapidSubject = (Deno.env.get("VAPID_SUBJECT") || "").trim();

  const emailConfigured = Boolean(resendKey && fromAddress && encryptionKey);
  const webPushConfigured = Boolean(
    vapidPublicKey && vapidPrivateKey && vapidSubject && encryptionKey,
  );

  // Configuration preflight only: no outbox rows are claimed and no messages
  // are sent. Delivery requires verified-consent E2E tests first.
  return json({
    ok: true,
    authenticated: true,
    delivery: {
      emailConfigured,
      webPushConfigured,
      ready: emailConfigured || webPushConfigured,
    },
  });
});
