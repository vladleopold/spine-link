import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const json = (body: unknown, status = 200, origin = "") =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      ...(origin ? {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Headers": "authorization, content-type",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Vary": "Origin",
      } : {}),
    },
  });

const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

function decodeKey(value: string): Uint8Array | null {
  try {
    const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
    const decoded = Uint8Array.from(atob(normalized), (char) => char.charCodeAt(0));
    return decoded.length === 32 ? decoded : null;
  } catch {
    return null;
  }
}

function serviceKey(): string {
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (legacy) return legacy;
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
    return String(keys.default || "");
  } catch {
    return "";
  }
}

function configuration() {
  const supabaseUrl = (Deno.env.get("SUPABASE_URL") || "").replace(/\/+$/, "");
  const siteUrl = (Deno.env.get("NOTIFICATION_SITE_URL") || "https://spine-link.vercel.app").replace(/\/+$/, "");
  const encryptionKey = decodeKey(Deno.env.get("NOTIFICATION_ENCRYPTION_KEY") || "");
  const lookupKey = decodeKey(Deno.env.get("NOTIFICATION_LOOKUP_HMAC_KEY") || "");
  const resendKey = (Deno.env.get("RESEND_API_KEY") || "").trim();
  const fromAddress = (Deno.env.get("NOTIFICATION_FROM_EMAIL") || "").trim();
  const key = serviceKey();
  return {
    supabaseUrl, siteUrl, encryptionKey, lookupKey, resendKey, fromAddress, key,
    ready: Boolean(supabaseUrl && siteUrl && encryptionKey && lookupKey && resendKey && fromAddress && key),
  };
}

async function rpc(
  config: ReturnType<typeof configuration>,
  name: string,
  args: Record<string, unknown>,
): Promise<Response> {
  return fetch(config.supabaseUrl + "/rest/v1/rpc/" + name, {
    method: "POST",
    headers: {
      apikey: config.key,
      Authorization: "Bearer " + config.key,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(args),
  });
}

async function sha256(value: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", value));
}

async function encryptEmail(email: string, rawKey: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", rawKey, "AES-GCM", false, ["encrypt"]);
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = new TextEncoder().encode(email);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, plaintext));
  const combined = new Uint8Array(nonce.length + ciphertext.length);
  combined.set(nonce);
  combined.set(ciphertext, nonce.length);
  return combined;
}

async function lookupHmac(email: string, rawKey: Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw", rawKey, { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  return hex(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(email))));
}

function bytea(value: Uint8Array): string {
  return "\\x" + hex(value);
}

Deno.serve(async (request: Request) => {
  const config = configuration();
  const configuredOrigin = config.siteUrl ? new URL(config.siteUrl).origin : "";
  const requestOrigin = request.headers.get("origin") || "";
  if (requestOrigin && requestOrigin !== configuredOrigin) {
    return json({ error: "ORIGIN_NOT_ALLOWED" }, 403);
  }
  const corsOrigin = requestOrigin && requestOrigin === configuredOrigin ? requestOrigin : "";

  if (request.method === "OPTIONS") return json({ ok: true }, 200, corsOrigin);

  if (request.method === "GET") {
    const url = new URL(request.url);
    if (url.searchParams.get("status") === "1") {
      return json({ ready: config.ready }, 200, corsOrigin);
    }

    const contactId = url.searchParams.get("contact") || "";
    const token = url.searchParams.get("token") || "";
    if (!config.ready || !/^[0-9a-f-]{36}$/i.test(contactId) || !/^[0-9a-f]{64}$/i.test(token)) {
      return Response.redirect(config.siteUrl + "/?notification=invalid", 303);
    }

    const tokenBytes = new Uint8Array(token.match(/.{2}/g)!.map((part) => parseInt(part, 16)));
    const tokenHash = await sha256(tokenBytes);
    const verification = await rpc(config, "verify_notification_contact", {
      p_contact_id: contactId,
      p_verification_token_hash: bytea(tokenHash),
    });
    const verified = verification.ok && await verification.json().catch(() => false) === true;
    return Response.redirect(
      config.siteUrl + (verified ? "/?notification=verified" : "/?notification=expired"),
      303,
    );
  }

  if (request.method !== "POST") return json({ error: "METHOD_NOT_ALLOWED" }, 405, corsOrigin);

  if (!config.ready) return json({ error: "NOTIFICATION_DELIVERY_NOT_CONFIGURED" }, 503, corsOrigin);

  const authorization = request.headers.get("authorization") || "";
  const accessToken = authorization.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() || "";
  if (!accessToken || accessToken.length > 4096) {
    return json({ error: "UNAUTHORIZED" }, 401, corsOrigin);
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return json({ error: "INVALID_JSON" }, 400, corsOrigin);
  }

  if (body.consent !== true || body.purpose !== "upload_status") {
    return json({ error: "EXPLICIT_CONSENT_REQUIRED" }, 400, corsOrigin);
  }
  const uploadId = typeof body.uploadId === "string" ? body.uploadId.trim() : "";
  if (!uploadId || uploadId.length > 220 || /[\u0000-\u001f]/.test(uploadId)) {
    return json({ error: "INVALID_UPLOAD_ID" }, 400, corsOrigin);
  }

  let identityResponse: Response;
  try {
    identityResponse = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
      headers: { Authorization: "Bearer " + accessToken },
    });
  } catch {
    return json({ error: "GOOGLE_IDENTITY_UNAVAILABLE" }, 503, corsOrigin);
  }
  if (!identityResponse.ok) return json({ error: "GOOGLE_TOKEN_REJECTED" }, 401, corsOrigin);
  const identity = await identityResponse.json().catch(() => null);
  const email = typeof identity?.email === "string" ? identity.email.trim().toLowerCase() : "";
  if (identity?.email_verified !== true || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return json({ error: "VERIFIED_GOOGLE_EMAIL_REQUIRED" }, 403, corsOrigin);
  }

  const verificationToken = crypto.getRandomValues(new Uint8Array(32));
  const tokenHex = hex(verificationToken);
  const tokenHash = await sha256(verificationToken);
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

  let ciphertext: Uint8Array;
  let lookup: string;
  try {
    ciphertext = await encryptEmail(email, config.encryptionKey!);
    lookup = await lookupHmac(email, config.lookupKey!);
  } catch {
    return json({ error: "CONTACT_ENCRYPTION_FAILED" }, 503, corsOrigin);
  }

  const registration = await rpc(config, "register_notification_contact", {
    p_upload_id: uploadId,
    p_email_ciphertext: bytea(ciphertext),
    p_email_lookup_hmac: lookup,
    p_consent_purpose: "upload_status",
    p_consented_at: new Date().toISOString(),
    p_verification_token_hash: bytea(tokenHash),
    p_verification_expires_at: expiresAt,
  });
  if (!registration.ok) return json({ error: "CONTACT_REGISTRATION_FAILED" }, 502, corsOrigin);
  const registered = await registration.json().catch(() => null);
  const contactId = typeof registered === "string" ? registered : "";
  if (!/^[0-9a-f-]{36}$/i.test(contactId)) {
    return json({ error: "CONTACT_REGISTRATION_INVALID" }, 502, corsOrigin);
  }

  const contactResponse = await fetch(
    config.supabaseUrl + "/rest/v1/notification_contacts?id=eq." + encodeURIComponent(contactId) + "&select=status",
    { headers: { apikey: config.key, Authorization: "Bearer " + config.key, Accept: "application/json" } },
  );
  const contacts = contactResponse.ok ? await contactResponse.json().catch(() => []) : [];
  const contact = Array.isArray(contacts) ? contacts[0] : null;
  if (!contact) {
    await rpc(config, "revoke_notification_contact", { p_contact_id: contactId, p_upload_id: uploadId });
    return json({ error: "CONTACT_STATUS_UNAVAILABLE" }, 503, corsOrigin);
  }
  if (contact.status === "verified") return json({ ok: true, alreadyVerified: true }, 200, corsOrigin);
  if (contact.status !== "pending_verification") {
    return json({ error: "CONTACT_NOT_PENDING_VERIFICATION" }, 409, corsOrigin);
  }

  const verifyUrl = config.supabaseUrl + "/functions/v1/notification-consent?contact=" +
    encodeURIComponent(contactId) + "&token=" + tokenHex;
  let emailResponse: Response;
  try {
    emailResponse = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + config.resendKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: config.fromAddress,
        to: [email],
        subject: "Confirm Spine-Link upload notifications",
        html: '<p>You requested email notifications for a Spine-Link upload.</p>' +
          '<p><a href="' + verifyUrl + '">Confirm email notifications</a></p>' +
          '<p>This link expires in 24 hours. If you did not request this, you can ignore this message.</p>',
      }),
    });
  } catch {
    await rpc(config, "revoke_notification_contact", { p_contact_id: contactId, p_upload_id: uploadId });
    return json({ error: "VERIFICATION_EMAIL_UNAVAILABLE" }, 503, corsOrigin);
  }

  if (!emailResponse.ok) {
    await rpc(config, "revoke_notification_contact", { p_contact_id: contactId, p_upload_id: uploadId });
    return json({ error: "VERIFICATION_EMAIL_REJECTED" }, 502, corsOrigin);
  }

  return json({ ok: true, verificationSent: true }, 200, corsOrigin);
});
