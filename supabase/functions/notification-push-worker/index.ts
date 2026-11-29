import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import webPush from "npm:web-push@4.0.0";
import { deliverPushBatch } from "./worker-core.mjs";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });

type ServerKey = { key: string; legacyJwt: boolean };
type RpcConfig = { url: string; headers: Record<string, string> };
type WebPushApi = {
  setVapidDetails(subject: string, publicKey: string, privateKey: string): void;
  sendNotification(
    subscription: Record<string, unknown>,
    payload: string,
    options: Record<string, unknown>,
  ): Promise<unknown>;
};

function getServerKey(): ServerKey | null {
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
    const current = String(keys.default || "").trim();
    if (current) return { key: current, legacyJwt: false };
  } catch {
    // Fall back only when the modern server-secret map is unavailable.
  }
  const legacy = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "").trim();
  return legacy ? { key: legacy, legacyJwt: true } : null;
}

function getRpcConfig(): RpcConfig | null {
  const url = (Deno.env.get("SUPABASE_URL") || "").replace(/\/+$/, "");
  const key = getServerKey();
  if (!url || !key) return null;
  const headers: Record<string, string> = {
    apikey: key.key,
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  if (key.legacyJwt) headers.Authorization = "Bearer " + key.key;
  return { url, headers };
}

async function rpc(
  config: RpcConfig,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const response = await fetch(config.url + "/rest/v1/rpc/" + name, {
    method: "POST",
    headers: config.headers,
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(15000),
    cache: "no-store",
  });
  if (!response.ok) {
    // Never include the PostgREST body: errors can contain private row context.
    throw new Error("notification RPC failed: " + name + " HTTP " + response.status);
  }
  return await response.json().catch(() => null);
}

function firstRow(value: unknown): Record<string, unknown> | null {
  const row = Array.isArray(value) ? value[0] : value;
  return row && typeof row === "object" ? row as Record<string, unknown> : null;
}

function validVapidSubject(value: string): boolean {
  try {
    const subject = new URL(value);
    return subject.protocol === "https:" || subject.protocol === "mailto:";
  } catch {
    return false;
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

  const config = getRpcConfig();
  if (!config) {
    return json({ error: { code: "SERVER_CONFIGURATION_UNAVAILABLE" } }, 503);
  }

  let authorized: unknown;
  try {
    authorized = await rpc(config, "verify_notification_worker_token", { p_token: workerToken });
  } catch {
    return json({ error: { code: "AUTHORIZATION_CHECK_UNAVAILABLE" } }, 503);
  }
  if (authorized !== true) {
    return json({ error: { code: "UNAUTHORIZED" } }, 401);
  }

  let status: Record<string, unknown> | null;
  try {
    status = firstRow(await rpc(config, "notification_worker_crypto_status", {}));
  } catch {
    return json({ error: { code: "CRYPTO_STATUS_UNAVAILABLE" } }, 503);
  }
  if (
    status?.encryption_key_configured !== true ||
    status?.vapid_public_key_configured !== true ||
    status?.vapid_private_key_configured !== true
  ) {
    return json({ error: { code: "WEB_PUSH_CRYPTO_NOT_CONFIGURED" } }, 503);
  }

  let vapid: Record<string, unknown> | null;
  try {
    vapid = firstRow(await rpc(config, "notification_worker_vapid_material", {}));
  } catch {
    return json({ error: { code: "VAPID_MATERIAL_UNAVAILABLE" } }, 503);
  }

  const publicKey = typeof vapid?.public_key === "string" ? vapid.public_key : "";
  const privateKey = typeof vapid?.private_key === "string" ? vapid.private_key : "";
  const subject = (Deno.env.get("VAPID_SUBJECT") || "https://spine-link.vercel.app").trim();
  if (
    !/^[A-Za-z0-9_-]{87}$/.test(publicKey) ||
    !/^[A-Za-z0-9_-]{43}$/.test(privateKey) ||
    !validVapidSubject(subject)
  ) {
    return json({ error: { code: "VAPID_MATERIAL_INVALID" } }, 503);
  }

  const webpush = webPush as unknown as WebPushApi;
  try {
    webpush.setVapidDetails(subject, publicKey, privateKey);
  } catch {
    return json({ error: { code: "VAPID_CONFIGURATION_INVALID" } }, 503);
  }

  let outboxRows: unknown;
  try {
    outboxRows = await rpc(config, "claim_push_notification_outbox", {
      p_limit: 5,
      p_lease_seconds: 900,
    });
  } catch {
    return json({ error: { code: "OUTBOX_CLAIM_FAILED" } }, 503);
  }

  if (!Array.isArray(outboxRows)) {
    return json({ error: { code: "OUTBOX_CLAIM_INVALID" } }, 503);
  }

  const totals = { claimed: outboxRows.length, sent: 0, failed: 0, permanent: 0, completed: 0 };
  for (const rawRow of outboxRows) {
    const row = rawRow && typeof rawRow === "object"
      ? rawRow as Record<string, unknown>
      : null;
    const outboxId = typeof row?.id === "string" ? row.id : "";
    const outboxLease = typeof row?.lease_token === "string" ? row.lease_token : "";
    if (!outboxId || !outboxLease) continue;

    try {
      // Process bounded batches. The database ledger gives every subscription
      // its own lease, so a retry never resends to subscriptions already marked sent.
      for (let batchNumber = 0; batchNumber < 5; batchNumber += 1) {
        const claimed = await rpc(config, "claim_notification_push_deliveries", {
          p_outbox_id: outboxId,
          p_outbox_lease_token: outboxLease,
          p_limit: 20,
          p_lease_seconds: 300,
        });
        if (!Array.isArray(claimed)) {
          throw new Error("push delivery claim returned an invalid response");
        }
        if (claimed.length === 0) break;

        const summary = await deliverPushBatch({
          deliveries: claimed,
          send: async (subscription, payload) => {
            await webpush.sendNotification(
              subscription as Record<string, unknown>,
              JSON.stringify(payload),
              { TTL: 3600, urgency: "normal" },
            );
          },
          finish: async (input) => {
            await rpc(config, "finish_notification_push_delivery", input);
          },
        });

        totals.sent += summary.sent;
        totals.failed += summary.failed;
        totals.permanent += summary.permanent;
        if (claimed.length < 20) break;
      }

      await rpc(config, "finish_push_notification_outbox", {
        p_outbox_id: outboxId,
        p_lease_token: outboxLease,
      });
      totals.completed += 1;
    } catch {
      // The lease will expire and the per-subscription ledger makes the retry safe.
      totals.failed += 1;
    }
  }

  // Return only aggregate counts; never include upload IDs, endpoints or payloads.
  return json({ ok: true, ...totals });
});
