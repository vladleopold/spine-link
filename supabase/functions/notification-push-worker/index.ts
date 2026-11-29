import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import webPush from "npm:web-push@3.6.7";

type ServerCredentials = {
  url: string;
  key: string;
  legacyJwt: boolean;
};

type RpcOptions = {
  method?: "GET" | "POST";
  body?: unknown;
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });

function serverCredentials(): ServerCredentials | null {
  const url = (Deno.env.get("SUPABASE_URL") || "").replace(/\/+$/, "");
  if (!url) return null;

  try {
    const keyMap = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
    const key = String(keyMap.default || "").trim();
    if (key) return { url, key, legacyJwt: false };
  } catch {
    // Fall back only when the current named-key map is not available.
  }

  const legacy = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "").trim();
  return legacy ? { url, key: legacy, legacyJwt: true } : null;
}

function databaseHeaders(credentials: ServerCredentials): Record<string, string> {
  const headers: Record<string, string> = {
    apikey: credentials.key,
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  if (credentials.legacyJwt) {
    headers.Authorization = "Bearer " + credentials.key;
  }
  return headers;
}

async function rpc<T>(
  credentials: ServerCredentials,
  name: string,
  body: unknown,
): Promise<T> {
  const response = await fetch(
    credentials.url + "/rest/v1/rpc/" + name,
    {
      method: "POST",
      headers: databaseHeaders(credentials),
      body: JSON.stringify(body),
    },
  );
  if (!response.ok) {
    // Do not forward provider/database response bodies; they may contain PII.
    throw new Error("database_rpc_" + name + "_http_" + response.status);
  }
  return await response.json() as T;
}

function statusCodeFromError(error: unknown): number {
  if (!error || typeof error !== "object") return 0;
  const value = Number((error as { statusCode?: unknown }).statusCode);
  return Number.isInteger(value) ? value : 0;
}

function genericMessage(eventType: string): { title: string; body: string } {
  switch (eventType) {
    case "upload_received":
      return { title: "Spine-Link", body: "Your upload was received." };
    case "files_ready":
      return { title: "Spine-Link", body: "Your uploaded project is ready." };
    case "recovery_available":
      return { title: "Spine-Link", body: "Your recovery information is available." };
    default:
      return { title: "Spine-Link", body: "Your upload has an update." };
  }
}

type OutboxItem = {
  id: string;
  upload_id: string;
  event_type: string;
  lease_token: string;
};

type Delivery = {
  subscription_id: string;
  status: "pending" | "sent" | "dead";
  subscription_data: {
    endpoint: string;
    keys: { p256dh: string; auth: string };
  } | null;
};

type VapidCredentials = {
  public_key: string;
  private_key: string;
  subject: string;
};

const MAX_OUTBOX_ITEMS = 1;
const MAX_RECIPIENTS_PER_ITEM = 20;
const LEASE_SECONDS = 300;

async function markItemFailed(
  credentials: ServerCredentials,
  item: OutboxItem,
  errorCode: string,
): Promise<void> {
  await rpc(credentials, "finish_notification_delivery", {
    p_outbox_id: item.id,
    p_lease_token: item.lease_token,
    p_success: false,
    p_provider_message_id: null,
    p_error: errorCode.slice(0, 500),
  });
}

async function processItem(
  credentials: ServerCredentials,
  item: OutboxItem,
  vapid: VapidCredentials,
): Promise<"sent" | "skipped" | "retry"> {
  const deliveries = await rpc<Delivery[]>(
    credentials,
    "prepare_notification_push_deliveries",
    {
      p_outbox_id: item.id,
      p_lease_token: item.lease_token,
    },
  );

  if (!Array.isArray(deliveries)) {
    throw new Error("invalid_push_delivery_context");
  }

  if (deliveries.length === 0) {
    await rpc(credentials, "skip_notification_push_delivery", {
      p_outbox_id: item.id,
      p_lease_token: item.lease_token,
      p_reason: "No active Web Push subscription with matching explicit consent",
    });
    return "skipped";
  }

  const message = genericMessage(item.event_type);
  const payload = JSON.stringify({
    title: message.title,
    body: message.body,
    tag: "spine-link-" + item.id,
    url: "/",
  });

  let pending = 0;
  let sent = 0;
  let dead = 0;
  let attempted = 0;

  for (const delivery of deliveries) {
    if (delivery.status === "sent") {
      sent++;
      continue;
    }
    if (delivery.status === "dead") {
      dead++;
      continue;
    }
    if (delivery.status !== "pending") {
      pending++;
      continue;
    }

    if (attempted >= MAX_RECIPIENTS_PER_ITEM) {
      pending++;
      continue;
    }
    attempted++;

    const subscription = delivery.subscription_data;
    if (
      !subscription ||
      typeof subscription.endpoint !== "string" ||
      !subscription.endpoint.startsWith("https://") ||
      !subscription.keys ||
      typeof subscription.keys.p256dh !== "string" ||
      typeof subscription.keys.auth !== "string"
    ) {
      const state = await rpc<string>(
        credentials,
        "record_notification_push_result",
        {
          p_outbox_id: item.id,
          p_lease_token: item.lease_token,
          p_subscription_id: delivery.subscription_id,
          p_success: false,
          p_permanent: true,
          p_revoke_subscription: false,
          p_provider_message_id: null,
          p_error: "invalid_stored_push_subscription",
        },
      );
      if (state === "dead") dead++;
      else pending++;
      continue;
    }

    try {
      const receipt = await webPush.sendNotification(
        subscription,
        payload,
        {
          vapidDetails: {
            subject: vapid.subject,
            publicKey: vapid.public_key,
            privateKey: vapid.private_key,
          },
          TTL: 300,
          urgency: "normal",
          timeout: 5000,
        },
      );

      const state = await rpc<string>(
        credentials,
        "record_notification_push_result",
        {
          p_outbox_id: item.id,
          p_lease_token: item.lease_token,
          p_subscription_id: delivery.subscription_id,
          p_success: true,
          p_permanent: false,
          p_revoke_subscription: false,
          p_provider_message_id: "webpush_http_" + String(receipt.statusCode || 201),
          p_error: null,
        },
      );
      if (state === "sent") sent++;
      else if (state === "dead") dead++;
      else pending++;
    } catch (error) {
      const statusCode = statusCodeFromError(error);
      const expired = statusCode === 404 || statusCode === 410;
      const permanent =
        expired ||
        (statusCode >= 400 && statusCode < 500 &&
          statusCode !== 408 && statusCode !== 425 &&
          statusCode !== 429 && statusCode !== 401 &&
          statusCode !== 403);

      const state = await rpc<string>(
        credentials,
        "record_notification_push_result",
        {
          p_outbox_id: item.id,
          p_lease_token: item.lease_token,
          p_subscription_id: delivery.subscription_id,
          p_success: false,
          p_permanent: permanent,
          p_revoke_subscription: expired,
          p_provider_message_id: null,
          p_error: statusCode
            ? "webpush_http_" + statusCode
            : "webpush_transport_error",
        },
      );

      if (state === "dead") dead++;
      else pending++;
    }
  }

  if (pending > 0) {
    await markItemFailed(
      credentials,
      item,
      "webpush_retry_pending:" + pending,
    );
    return "retry";
  }

  await rpc(credentials, "finish_notification_delivery", {
    p_outbox_id: item.id,
    p_lease_token: item.lease_token,
    p_success: true,
    p_provider_message_id: "webpush:sent=" + sent + ";expired_or_invalid=" + dead,
    p_error: null,
  });
  return "sent";
}

Deno.serve(async (request: Request) => {
  if (request.method !== "POST") {
    return json({ error: { code: "METHOD_NOT_ALLOWED" } }, 405);
  }

  const workerToken = request.headers.get("x-notification-worker-token") || "";
  if (!/^[a-f0-9]{64}$/.test(workerToken)) {
    return json({ error: { code: "UNAUTHORIZED" } }, 401);
  }

  const credentials = serverCredentials();
  if (!credentials) {
    return json({ error: { code: "SERVER_CONFIGURATION_UNAVAILABLE" } }, 503);
  }

  let authorized: boolean;
  try {
    authorized = await rpc<boolean>(
      credentials,
      "verify_notification_worker_token",
      { p_token: workerToken },
    );
  } catch {
    return json({ error: { code: "AUTHORIZATION_CHECK_UNAVAILABLE" } }, 503);
  }
  if (authorized !== true) {
    return json({ error: { code: "UNAUTHORIZED" } }, 401);
  }

  let vapidRows: VapidCredentials[];
  try {
    vapidRows = await rpc<VapidCredentials[]>(
      credentials,
      "get_notification_vapid_credentials",
      {},
    );
  } catch {
    return json({ error: { code: "VAPID_CREDENTIALS_UNAVAILABLE" } }, 503);
  }

  const vapid = Array.isArray(vapidRows) ? vapidRows[0] : null;
  if (
    !vapid ||
    !/^[A-Za-z0-9_-]{87}$/.test(vapid.public_key || "") ||
    !/^[A-Za-z0-9_-]{43}$/.test(vapid.private_key || "") ||
    vapid.subject !== "https://spine-link.vercel.app"
  ) {
    return json({ error: { code: "VAPID_CONFIGURATION_INVALID" } }, 503);
  }

  let options: Record<string, unknown>;
  try {
    const body = await request.json();
    options = body && typeof body === "object" && !Array.isArray(body) ? body : {};
  } catch {
    return json({ error: { code: "INVALID_JSON_BODY" } }, 400);
  }

  // Authenticated readiness probe; importantly, it never claims outbox rows.
  if (options.dryRun === true) {
    return json({
      ok: true,
      authenticated: true,
      vapidConfigured: true,
      workerReady: true,
      dryRun: true,
    });
  }

  let claimed: OutboxItem[];
  try {
    claimed = await rpc<OutboxItem[]>(
      credentials,
      "claim_push_notification_outbox",
      {
        p_limit: MAX_OUTBOX_ITEMS,
        p_lease_seconds: LEASE_SECONDS,
      },
    );
  } catch {
    return json({ error: { code: "OUTBOX_CLAIM_FAILED" } }, 503);
  }

  if (!Array.isArray(claimed)) {
    return json({ error: { code: "OUTBOX_CLAIM_INVALID" } }, 503);
  }

  const result = { claimed: claimed.length, sent: 0, skipped: 0, retry: 0 };

  for (const item of claimed) {
    try {
      const outcome = await processItem(credentials, item, vapid);
      result[outcome]++;
    } catch {
      try {
        await markItemFailed(credentials, item, "webpush_worker_internal_error");
      } catch {
        // The lease expires automatically if the completion RPC is unavailable.
      }
      result.retry++;
    }
  }

  return json({ ok: true, ...result });
});
