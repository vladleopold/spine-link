import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });

function getSecretKey(): string {
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (legacy) return legacy;

  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
    return String(keys.default || "");
  } catch {
    return "";
  }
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
  const serviceKey = getSecretKey();
  if (!supabaseUrl || !serviceKey) {
    return json({ error: { code: "SERVER_CONFIGURATION_UNAVAILABLE" } }, 503);
  }

  let authResponse: Response;
  try {
    authResponse = await fetch(
      supabaseUrl + "/rest/v1/rpc/verify_notification_worker_token",
      {
        method: "POST",
        headers: {
          apikey: serviceKey,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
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
