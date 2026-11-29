import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const APP_ORIGIN = "https://spine-link.vercel.app";
const json = (body: unknown, status = 200, origin = APP_ORIGIN) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Vary": "Origin",
    },
  });

type ServerKey = { key: string; legacyJwt: boolean };

function getServerKey(): ServerKey | null {
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
    const current = String(keys.default || "").trim();
    if (current) return { key: current, legacyJwt: false };
  } catch {
    // Fall back to legacy JWT service-role key where needed.
  }
  const legacy = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "").trim();
  return legacy ? { key: legacy, legacyJwt: true } : null;
}

Deno.serve(async (request: Request) => {
  const origin = request.headers.get("origin") || "";
  if (origin && origin !== APP_ORIGIN) {
    return json({ error: { code: "ORIGIN_NOT_ALLOWED" } }, 403);
  }
  if (request.method === "OPTIONS") return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": APP_ORIGIN,
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Vary": "Origin",
    },
  });
  if (request.method !== "GET") {
    return json({ error: { code: "METHOD_NOT_ALLOWED" } }, 405);
  }

  const supabaseUrl = (Deno.env.get("SUPABASE_URL") || "").replace(/\/+$/, "");
  const serverKey = getServerKey();
  if (!supabaseUrl || !serverKey) {
    return json({ error: { code: "SERVER_CONFIGURATION_UNAVAILABLE" } }, 503);
  }

  const headers: Record<string, string> = {
    apikey: serverKey.key,
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  if (serverKey.legacyJwt) headers.Authorization = `Bearer ${serverKey.key}`;

  let result: Response;
  try {
    result = await fetch(supabaseUrl + "/rest/v1/rpc/get_notification_crypto_status", {
      method: "POST",
      headers,
      body: "{}",
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    return json({ error: { code: "CONFIG_LOOKUP_UNAVAILABLE" } }, 503);
  }
  if (!result.ok) return json({ error: { code: "CONFIG_LOOKUP_UNAVAILABLE" } }, 503);
  const status = await result.json().catch(() => null);
  if (!status || status.vapidConfigured !== true ||
      typeof status.vapidPublicKey !== "string" ||
      !/^[A-Za-z0-9_-]{87}$/.test(status.vapidPublicKey)) {
    return json({ error: { code: "PUSH_NOT_CONFIGURED" } }, 503);
  }

  // A VAPID public key is intentionally public. The private key remains in Vault.
  return json({
    publicKey: status.vapidPublicKey,
    subject: APP_ORIGIN,
  });
});
