import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const APP_ORIGIN = "https://spine-link.vercel.app";

const json = (body: unknown, status = 200, cors = true) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      ...(cors ? {
        "Access-Control-Allow-Origin": APP_ORIGIN,
        "Access-Control-Allow-Methods": "GET, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
        "Vary": "Origin",
      } : {}),
    },
  });

type ServerKey = { key: string; legacyJwt: boolean };

function getServerKey(): ServerKey | null {
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
    const current = String(keys.default || "").trim();
    if (current) return { key: current, legacyJwt: false };
  } catch {
    // Legacy service-role JWT is used only if the current secret map is unavailable.
  }
  const legacy = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "").trim();
  return legacy ? { key: legacy, legacyJwt: true } : null;
}

Deno.serve(async (request: Request) => {
  const origin = request.headers.get("origin") || "";
  if (origin && origin !== APP_ORIGIN) {
    return json({ error: { code: "ORIGIN_NOT_ALLOWED" } }, 403, false);
  }

  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": APP_ORIGIN,
        "Access-Control-Allow-Methods": "GET, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
        "Vary": "Origin",
        "Cache-Control": "no-store",
      },
    });
  }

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
  if (serverKey.legacyJwt) {
    headers.Authorization = `Bearer ${serverKey.key}`;
  }

  let response: Response;
  try {
    response = await fetch(
      supabaseUrl + "/rest/v1/rpc/get_notification_vapid_public_key",
      {
        method: "POST",
        headers,
        body: "{}",
        signal: AbortSignal.timeout(8000),
      },
    );
  } catch {
    return json({ error: { code: "PUBLIC_KEY_LOOKUP_UNAVAILABLE" } }, 503);
  }

  if (!response.ok) {
    return json({ error: { code: "PUBLIC_KEY_LOOKUP_UNAVAILABLE" } }, 503);
  }

  const publicKey = await response.json().catch(() => null);
  if (typeof publicKey !== "string" || !/^[A-Za-z0-9_-]{87}$/.test(publicKey)) {
    return json({ error: { code: "PUSH_NOT_CONFIGURED" } }, 503);
  }

  // This is a public VAPID key. Private material remains inside Vault.
  return json({ publicKey, subject: APP_ORIGIN });
});
