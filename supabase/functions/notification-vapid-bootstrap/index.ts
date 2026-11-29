import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

type ServerKey = { key: string; legacyJwt: boolean };

function getServerKey(): ServerKey | null {
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
    const current = String(keys.default || "").trim();
    if (current) return { key: current, legacyJwt: false };
  } catch {
    // Use the legacy JWT only when the named secret-key map is unavailable.
  }
  const legacy = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "").trim();
  return legacy ? { key: legacy, legacyJwt: true } : null;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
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

  const headers: Record<string, string> = {
    apikey: serverKey.key,
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  if (serverKey.legacyJwt) headers.Authorization = "Bearer " + serverKey.key;

  let verified: Response;
  try {
    verified = await fetch(supabaseUrl + "/rest/v1/rpc/verify_notification_worker_token", {
      method: "POST",
      headers,
      body: JSON.stringify({ p_token: workerToken }),
    });
  } catch {
    return json({ error: { code: "AUTHORIZATION_CHECK_UNAVAILABLE" } }, 503);
  }
  if (!verified.ok) return json({ error: { code: "AUTHORIZATION_CHECK_UNAVAILABLE" } }, 503);
  if (await verified.json().catch(() => false) !== true) {
    return json({ error: { code: "UNAUTHORIZED" } }, 401);
  }

  let statusResponse: Response;
  try {
    statusResponse = await fetch(supabaseUrl + "/rest/v1/rpc/notification_worker_crypto_status", {
      method: "POST",
      headers,
      body: "{}",
    });
  } catch {
    return json({ error: { code: "CRYPTO_STATUS_UNAVAILABLE" } }, 503);
  }
  if (!statusResponse.ok) return json({ error: { code: "CRYPTO_STATUS_UNAVAILABLE" } }, 503);
  const statusRows = await statusResponse.json().catch(() => null);
  const status = Array.isArray(statusRows) ? statusRows[0] : statusRows;
  if (!status || typeof status !== "object") {
    return json({ error: { code: "CRYPTO_STATUS_INVALID" } }, 503);
  }

  const publicExists = status.vapid_public_key_configured === true;
  const privateExists = status.vapid_private_key_configured === true;
  if (publicExists && privateExists) {
    return json({ ok: true, created: false, configured: true });
  }
  if (publicExists || privateExists) {
    return json({ error: { code: "VAPID_KEYPAIR_INCOMPLETE" } }, 503);
  }

  let publicKey: string;
  let privateKey: string;
  try {
    const keyPair = await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["sign", "verify"],
    );
    const publicBytes = new Uint8Array(await crypto.subtle.exportKey("raw", keyPair.publicKey));
    const privateJwk = await crypto.subtle.exportKey("jwk", keyPair.privateKey);
    if (publicBytes.length !== 65 || publicBytes[0] !== 4 ||
        typeof privateJwk.d !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(privateJwk.d)) {
      return json({ error: { code: "VAPID_KEY_GENERATION_INVALID" } }, 503);
    }
    publicKey = toBase64Url(publicBytes);
    privateKey = privateJwk.d;
    if (!/^[A-Za-z0-9_-]{87}$/.test(publicKey)) {
      return json({ error: { code: "VAPID_PUBLIC_KEY_INVALID" } }, 503);
    }
  } catch {
    return json({ error: { code: "VAPID_KEY_GENERATION_FAILED" } }, 503);
  }

  let storeResponse: Response;
  try {
    storeResponse = await fetch(supabaseUrl + "/rest/v1/rpc/store_notification_vapid_keys", {
      method: "POST",
      headers,
      body: JSON.stringify({ p_public_key: publicKey, p_private_key: privateKey }),
    });
  } catch {
    return json({ error: { code: "VAPID_KEY_STORAGE_UNAVAILABLE" } }, 503);
  }
  if (!storeResponse.ok) {
    return json({ error: { code: "VAPID_KEY_STORAGE_FAILED" } }, 503);
  }
  const created = await storeResponse.json().catch(() => false);
  if (created !== true && created !== false) {
    return json({ error: { code: "VAPID_KEY_STORAGE_INVALID" } }, 503);
  }

  // Never return the public or private key in this internal bootstrap response.
  return json({ ok: true, created, configured: true });
});
