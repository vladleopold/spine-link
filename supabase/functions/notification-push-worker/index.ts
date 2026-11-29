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

type EmailDelivery = {
  delivery_id: string;
  contact_id: string;
  status: "pending" | "sent" | "dead";
  email_ciphertext: string | null;
};

function decodeHex(value: string): Uint8Array | null {
  const normalized = value.startsWith("\\x") ? value.slice(2) : value;
  if (!/^(?:[a-f0-9]{2})+$/i.test(normalized)) return null;
  return new Uint8Array(normalized.match(/.{2}/g)!.map((part) => parseInt(part, 16)));
}

async function decryptEmail(ciphertext: string, rawKeyHex: string): Promise<string> {
  const keyBytes = decodeHex(rawKeyHex);
  const encrypted = decodeHex(ciphertext);
  if (!keyBytes || keyBytes.length !== 32 || !encrypted || encrypted.length < 29) {
    throw new Error("invalid_email_ciphertext");
  }
  const key = await crypto.subtle.importKey("raw", keyBytes, "AES-GCM", false, ["decrypt"]);
  const nonce = encrypted.slice(0, 12);
  const payload = encrypted.slice(12);
  const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, key, payload);
  const email = new TextDecoder("utf-8", { fatal: true }).decode(plaintext);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("invalid_decrypted_email");
  return email;
}

async function processEmailDeliveries(
  credentials: ServerCredentials,
  item: OutboxItem,
  message: { title: string; body: string },
): Promise<{ count: number; pending: number; sent: number; dead: number }> {
  const deliveries = await rpc<EmailDelivery[]>(
    credentials,
    "prepare_notification_email_deliveries",
    { p_outbox_id: item.id, p_lease_token: item.lease_token },
  );
  if (!Array.isArray(deliveries)) throw new Error("invalid_email_delivery_context");

  let pending = 0;
  let sent = 0;
  let dead = 0;
  let attempted = 0;
  const resendKey = (Deno.env.get("RESEND_API_KEY") || "").trim();
  const fromAddress = (Deno.env.get("NOTIFICATION_FROM_EMAIL") || "").trim();

  const pendingDeliveries = deliveries.filter((delivery) => delivery.status === "pending");
  let encryptionKey = "";
  if (pendingDeliveries.length > 0) {
    if (!resendKey || !fromAddress) throw new Error("email_provider_not_configured");
    const material = await rpc<Array<{ encryption_key: string }>>(
      credentials,
      "notification_consent_crypto_material",
      {},
    );
    encryptionKey = Array.isArray(material) ? String(material[0]?.encryption_key || "") : "";
    if (!/^[a-f0-9]{64}$/i.test(encryptionKey)) throw new Error("email_encryption_key_unavailable");
  }

  for (const delivery of deliveries) {
    if (delivery.status === "sent") { sent++; continue; }
    if (delivery.status === "dead") { dead++; continue; }
    if (delivery.status !== "pending") { pending++; continue; }
    if (attempted >= MAX_RECIPIENTS_PER_ITEM) { pending++; continue; }
    attempted++;

    const eligible = await rpc<boolean>(
      credentials,
      "notification_email_contact_is_eligible",
      {
        p_outbox_id: item.id,
        p_lease_token: item.lease_token,
        p_contact_id: delivery.contact_id,
      },
    );
    if (eligible !== true) {
      const state = await rpc<string>(
        credentials,
        "record_notification_email_result",
        {
          p_outbox_id: item.id,
          p_lease_token: item.lease_token,
          p_contact_id: delivery.contact_id,
          p_success: false,
          p_permanent: true,
          p_provider_message_id: null,
          p_error: "consent_revoked_or_no_longer_eligible",
        },
      );
      if (state === "dead") dead++; else pending++;
      continue;
    }

    try {
      if (!delivery.email_ciphertext) throw new Error("missing_email_ciphertext");
      const recipient = await decryptEmail(delivery.email_ciphertext, encryptionKey);

      // Consent can be revoked while the encrypted address is being decrypted.
      // Revalidate after decryption and immediately before the external provider call.
      const stillEligible = await rpc<boolean>(
        credentials,
        "notification_email_contact_is_eligible",
        {
          p_outbox_id: item.id,
          p_lease_token: item.lease_token,
          p_contact_id: delivery.contact_id,
        },
      );
      if (stillEligible !== true) {
        const state = await rpc<string>(
          credentials,
          "record_notification_email_result",
          {
            p_outbox_id: item.id,
            p_lease_token: item.lease_token,
            p_contact_id: delivery.contact_id,
            p_success: false,
            p_permanent: true,
            p_provider_message_id: null,
            p_error: "consent_revoked_or_no_longer_eligible",
          },
        );
        if (state === "dead") dead++; else pending++;
        continue;
      }

      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + resendKey,
          "Content-Type": "application/json",
          "Idempotency-Key": "spine-link-outbox-" + delivery.delivery_id,
        },
        body: JSON.stringify({
          from: fromAddress,
          to: [recipient],
          subject: message.title,
          text: message.body,
          html: "<p>" + message.body + "</p>",
        }),
        signal: AbortSignal.timeout(15000),
      });

      if (!response.ok) {
        const transient = response.status === 401 || response.status === 403 ||
          response.status === 408 || response.status === 409 ||
          response.status === 425 || response.status === 429 || response.status >= 500;
        const state = await rpc<string>(
          credentials,
          "record_notification_email_result",
          {
            p_outbox_id: item.id,
            p_lease_token: item.lease_token,
            p_contact_id: delivery.contact_id,
            p_success: false,
            p_permanent: !transient,
            p_provider_message_id: null,
            p_error: "resend_http_" + response.status,
          },
        );
        if (state === "dead") dead++; else pending++;
        continue;
      }

      const provider = await response.json().catch(() => ({}));
      const state = await rpc<string>(
        credentials,
        "record_notification_email_result",
        {
          p_outbox_id: item.id,
          p_lease_token: item.lease_token,
          p_contact_id: delivery.contact_id,
          p_success: true,
          p_permanent: false,
          p_provider_message_id: typeof provider.id === "string" ? provider.id : "resend_accepted",
          p_error: null,
        },
      );
      if (state === "sent") sent++; else if (state === "dead") dead++; else pending++;
    } catch (error) {
      const statusCode = statusCodeFromError(error);
      const state = await rpc<string>(
        credentials,
        "record_notification_email_result",
        {
          p_outbox_id: item.id,
          p_lease_token: item.lease_token,
          p_contact_id: delivery.contact_id,
          p_success: false,
          p_permanent: false,
          p_provider_message_id: null,
          p_error: statusCode ? "email_transport_http_" + statusCode : "email_delivery_transport_error",
        },
      );
      if (state === "dead") dead++; else pending++;
    }
  }

  return { count: deliveries.length, pending, sent, dead };
}

async function processItem(
  credentials: ServerCredentials,
  item: OutboxItem,
  vapid: VapidCredentials | null,
): Promise<"sent" | "skipped" | "retry"> {
  const pushDeliveries = await rpc<Delivery[]>(
    credentials,
    "prepare_notification_push_deliveries",
    { p_outbox_id: item.id, p_lease_token: item.lease_token },
  );
  if (!Array.isArray(pushDeliveries)) throw new Error("invalid_push_delivery_context");

  const message = genericMessage(item.event_type);
  let pushPending = 0;
  let pushSent = 0;
  let pushDead = 0;
  let attemptedPush = 0;

  const payload = JSON.stringify({
    title: message.title,
    body: message.body,
    tag: "spine-link-" + item.id,
    url: "/",
  });

  for (const delivery of pushDeliveries) {
    if (delivery.status === "sent") { pushSent++; continue; }
    if (delivery.status === "dead") { pushDead++; continue; }
    if (delivery.status !== "pending") { pushPending++; continue; }
    if (attemptedPush >= MAX_RECIPIENTS_PER_ITEM) { pushPending++; continue; }
    attemptedPush++;

    const subscription = delivery.subscription_data;
    if (
      !subscription ||
      typeof subscription.endpoint !== "string" ||
      !subscription.endpoint.startsWith("https://") ||
      !subscription.keys ||
      typeof subscription.keys.p256dh !== "string" ||
      typeof subscription.keys.auth !== "string"
    ) {
      const state = await rpc<string>(credentials, "record_notification_push_result", {
        p_outbox_id: item.id, p_lease_token: item.lease_token,
        p_subscription_id: delivery.subscription_id,
        p_success: false, p_permanent: true, p_revoke_subscription: false,
        p_provider_message_id: null, p_error: "invalid_stored_push_subscription",
      });
      if (state === "dead") pushDead++; else pushPending++;
      continue;
    }

    if (!vapid) {
      // Email remains an independent delivery channel. Leave pending Push
      // receipts for a later retry when VAPID credentials are provisioned.
      pushPending++;
      continue;
    }

    try {
      // Re-check consent after decrypting the stored endpoint and immediately
      // before contacting the external Push provider. Revoked receipts are
      // atomically finalized by the guard RPC and are never sent.
      const eligible = await rpc<boolean>(
        credentials,
        "notification_push_subscription_is_eligible",
        {
          p_outbox_id: item.id,
          p_lease_token: item.lease_token,
          p_subscription_id: delivery.subscription_id,
        },
      );
      if (eligible !== true) {
        pushDead++;
        continue;
      }

      const receipt = await webPush.sendNotification(subscription, payload, {
        vapidDetails: {
          subject: vapid.subject,
          publicKey: vapid.public_key,
          privateKey: vapid.private_key,
        },
        TTL: 300,
        urgency: "normal",
        timeout: 5000,
      });
      const state = await rpc<string>(credentials, "record_notification_push_result", {
        p_outbox_id: item.id, p_lease_token: item.lease_token,
        p_subscription_id: delivery.subscription_id,
        p_success: true, p_permanent: false, p_revoke_subscription: false,
        p_provider_message_id: "webpush_http_" + String(receipt.statusCode || 201),
        p_error: null,
      });
      if (state === "sent") pushSent++; else if (state === "dead") pushDead++; else pushPending++;
    } catch (error) {
      const statusCode = statusCodeFromError(error);
      const expired = statusCode === 404 || statusCode === 410;
      const permanent = expired || (
        statusCode >= 400 && statusCode < 500 &&
        statusCode !== 408 && statusCode !== 425 &&
        statusCode !== 429 && statusCode !== 401 && statusCode !== 403
      );
      const state = await rpc<string>(credentials, "record_notification_push_result", {
        p_outbox_id: item.id, p_lease_token: item.lease_token,
        p_subscription_id: delivery.subscription_id,
        p_success: false, p_permanent: permanent, p_revoke_subscription: expired,
        p_provider_message_id: null,
        p_error: statusCode ? "webpush_http_" + statusCode : "webpush_transport_error",
      });
      if (state === "dead") pushDead++; else pushPending++;
    }
  }

  const email = await processEmailDeliveries(credentials, item, message);
  const hasRecipients = pushDeliveries.length > 0 || email.count > 0;
  const totalPending = pushPending + email.pending;

  if (totalPending > 0) {
    await markItemFailed(
      credentials,
      item,
      "delivery_retry_pending:push=" + pushPending + ";email=" + email.pending,
    );
    return "retry";
  }

  if (!hasRecipients) {
    await rpc(credentials, "skip_notification_push_delivery", {
      p_outbox_id: item.id,
      p_lease_token: item.lease_token,
      p_reason: "No active, verified recipient with matching explicit consent",
    });
    return "skipped";
  }

  await rpc(credentials, "finish_notification_delivery", {
    p_outbox_id: item.id,
    p_lease_token: item.lease_token,
    p_success: true,
    p_provider_message_id:
      "push:sent=" + pushSent + ";dead=" + pushDead +
      ";email:sent=" + email.sent + ";dead=" + email.dead,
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

  let vapidRows: VapidCredentials[] = [];
  try {
    vapidRows = await rpc<VapidCredentials[]>(
      credentials,
      "get_notification_vapid_credentials",
      {},
    );
  } catch {
    // A missing Push configuration must not disable the independent email
    // channel. Pending Push receipts stay pending and are retried later.
    vapidRows = [];
  }

  const candidateVapid = Array.isArray(vapidRows) ? vapidRows[0] : null;
  const vapid = candidateVapid &&
    /^[A-Za-z0-9_-]{87}$/.test(candidateVapid.public_key || "") &&
    /^[A-Za-z0-9_-]{43}$/.test(candidateVapid.private_key || "") &&
    candidateVapid.subject === "https://spine-link.vercel.app"
      ? candidateVapid
      : null;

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
      vapidConfigured: vapid !== null,
      emailWorkerImplemented: true,
      workerReady: true,
      dryRun: true,
    });
  }

  let claimed: OutboxItem[];
  try {
    claimed = await rpc<OutboxItem[]>(
      credentials,
      "claim_notification_outbox",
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
