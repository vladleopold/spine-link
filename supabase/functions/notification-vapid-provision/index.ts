import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createVapidKeyPair } from "./vapid-keys.mjs";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });

type ServerKey = { key: string; legacyJwt: boolean };

function getServerKey(): ServerKey | null {
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
    const current = String(keys.default || "").trim();
    if (current) return { key: current, legacyJwt: false };
  } catch {
    // Fall through to the legacy JWT service-role key.
  }
  const legacy = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "").trim();
  return legacy ? { key: legacy, legacyJwt: true } : null;
}

function rpcHeaders(serverKey: ServerKey): Record<string, string> {
  const headers: Record<string, string> = {
    apikey: serverKey.key,
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  // A new sb_secret_* key belongs only in apikey. Legacy service-role JWTs
  // still require Authorization: Bearer for compatibility.
  if (serverKey.legacyJwt) headers.Authorization = "Bearer " + serverKey.key;
  return headers;
}

async function callRpc(
  url: string,
  headers: Record<string, string>,
  functionName: string,
  body: Record<string, unknown>,
): Promise<Response> {
  return await fetch(url + "/rest/v1/rpc/" + functionName, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(12000),
    cache: "no-store",
  });
}

function firstRow(value: unknown): Record<string, unknown> | null {
  const row = Array.isArray(value) ? value[0] : value;
  return row && typeof row === "object" ? row as Record<string, unknown> : null;
}

Deno.serve(async (request: Request) => {
  if (request.method !== "POST") return json({ error: { code: "METHOD_NOT_ALLOWED" } }, 405);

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

  const headers = rpcHeaders(serverKey);
  let authResponse: Response;
  try {
    authResponse = await callRpc(
      supabaseUrl,
      headers,
      "verify_notification_worker_token",
      { p_token: workerToken },
    );
  } catch {
    return json({ error: { code: "AUTHORIZATION_CHECK_UNAVAILABLE" } }, 503);
  }
  if (!authResponse.ok) {
    return json({ error: { code: "AUTHORIZATION_CHECK_UNAVAILABLE" } }, 503);
  }
  if (await authResponse.json().catch(() => false) !== true) {
    return json({ error: { code: "UNAUTHORIZED" } }, 401);
  }

  let statusResponse: Response;
  try {
    statusResponse = await callRpc(
      supabaseUrl,
      headers,
      "notification_worker_crypto_status",
      {},
    );
  } catch {
    return json({ error: { code: "CRYPTO_STATUS_UNAVAILABLE" } }, 503);
  }
  if (!statusResponse.ok) {
    return json({ error: { code: "CRYPTO_STATUS_UNAVAILABLE" } }, 503);
  }

  const statusRow = firstRow(await statusResponse.json().catch(() => null));
  if (!statusRow ||
      statusRow.encryption_key_configured !== true ||
      statusRow.lookup_hmac_key_configured !== true) {
    return json({ error: { code: "NOTIFICATION_CRYPTO_NOT_READY" } }, 503);
  }

  const publicConfigured = statusRow.vapid_public_key_configured === true;
  const privateConfigured = statusRow.vapid_private_key_configured === true;
  if (publicConfigured && privateConfigured) {
    return json({ ok: true, configured: true, created: false });
  }
  if (publicConfigured !== privateConfigured) {
    return json({ error: { code: "VAPID_CONFIGURATION_INCOMPLETE" } }, 503);
  }

  let generated: { publicKey: string; privateKey: string };
  try {
    generated = await createVapidKeyPair();
  } catch {
    return json({ error: { code: "VAPID_GENERATION_FAILED" } }, 503);
  }

  let provisionResponse: Response;
  try {
    provisionResponse = await callRpc(
      supabaseUrl,
      headers,
      "provision_notification_vapid_keys",
      {
        p_public_key: generated.publicKey,
        p_private_key: generated.privateKey,
      },
    );
  } catch {
    return json({ error: { code: "VAPID_PROVISION_FAILED" } }, 503);
  }
  if (!provisionResponse.ok) {
    return json({ error: { code: "VAPID_PROVISION_FAILED" } }, 503);
  }
  const provisioned = await provisionResponse.json().catch(() => null);
  if (typeof provisioned !== "boolean") {
    return json({ error: { code: "VAPID_PROVISION_RECEIPT_INVALID" } }, 503);
  }

  // Re-read presence booleans after the atomic Vault write. Never return or log
  // either key; only the public configuration status leaves this function.
  let verifiedResponse: Response;
  try {
    verifiedResponse = await callRpc(
      supabaseUrl,
      headers,
      "notification_worker_crypto_status",
      {},
    );
  } catch {
    return json({ error: { code: "VAPID_VERIFICATION_UNAVAILABLE" } }, 503);
  }
  if (!verifiedResponse.ok) {
    return json({ error: { code: "VAPID_VERIFICATION_UNAVAILABLE" } }, 503);
  }
  const verified = firstRow(await verifiedResponse.json().catch(() => null));
  if (
    verified?.encryption_key_configured !== true ||
    verified?.lookup_hmac_key_configured !== true ||
    verified?.vapid_public_key_configured !== true ||
    verified?.vapid_private_key_configured !== true
  ) {
    return json({ error: { code: "VAPID_PROVISIONING_NOT_VERIFIED" } }, 503);
  }

  return json({ ok: true, configured: true, created: provisioned });
});
