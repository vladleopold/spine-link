import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createNotificationKeyMaterial } from "./crypto.js";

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
    // Use legacy service-role JWT only when the current secret-key map is absent.
  }
  const legacy = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "").trim();
  return legacy ? { key: legacy, legacyJwt: true } : null;
}

function getHeaders(serverKey: ServerKey): Record<string, string> {
  const headers: Record<string, string> = {
    apikey: serverKey.key,
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  if (serverKey.legacyJwt) headers.Authorization = `Bearer ${serverKey.key}`;
  return headers;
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

  const headers = getHeaders(serverKey);
  const fetchRpc = async (name: string, body: unknown) => fetch(
    supabaseUrl + "/rest/v1/rpc/" + name,
    {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    },
  );

  let authorization: Response;
  try {
    authorization = await fetchRpc("verify_notification_worker_token", {
      p_token: workerToken,
    });
  } catch {
    return json({ error: { code: "AUTHORIZATION_CHECK_UNAVAILABLE" } }, 503);
  }
  if (!authorization.ok) {
    return json({ error: { code: "AUTHORIZATION_CHECK_UNAVAILABLE" } }, 503);
  }
  if (await authorization.json().catch(() => false) !== true) {
    return json({ error: { code: "UNAUTHORIZED" } }, 401);
  }

  let material: Awaited<ReturnType<typeof createNotificationKeyMaterial>>;
  try {
    material = await createNotificationKeyMaterial();
  } catch {
    return json({ error: { code: "KEY_GENERATION_FAILED" } }, 500);
  }

  let stored: Response;
  try {
    stored = await fetchRpc("store_notification_crypto_keys", {
      p_encryption_key: material.encryptionKey,
      p_vapid_public_key: material.vapidPublicKey,
      p_vapid_private_key: material.vapidPrivateKey,
    });
  } catch {
    return json({ error: { code: "KEY_STORAGE_UNAVAILABLE" } }, 503);
  }
  if (!stored.ok) {
    return json({ error: { code: "KEY_STORAGE_FAILED" } }, 503);
  }

  const storageResult = await stored.json().catch(() => null);
  if (!storageResult || storageResult.configured !== true ||
      typeof storageResult.created !== "boolean") {
    return json({ error: { code: "KEY_STORAGE_RESULT_INVALID" } }, 502);
  }

  // Never return, log, or persist the private key or encryption key outside Vault.
  return json({
    ok: true,
    created: storageResult.created,
    encryptionConfigured: true,
    vapidConfigured: true,
  });
});
