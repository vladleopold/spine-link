const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

async function githubRequest(path: string, token: string) {
  return fetch("https://api.github.com" + path, {
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: "Bearer " + token,
      "X-GitHub-Api-Version": "2022-11-28",
    },
  });
}

function databaseCredentials(): { url: string; key: string; legacyJwt: boolean } | null {
  const url = (Deno.env.get("SUPABASE_URL") || "").replace(/\/+$/, "");
  if (!url) return null;

  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
    const current = String(keys.default || "").trim();
    if (current) return { url, key: current, legacyJwt: false };
  } catch {
    // Fall back to the legacy JWT only when the key map is unavailable.
  }

  const legacy = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "").trim();
  return legacy ? { url, key: legacy, legacyJwt: true } : null;
}

Deno.serve(async (request: Request) => {
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const tokenMatch = (request.headers.get("authorization") || "").match(/^Bearer\s+(.+)$/i);
  const githubToken = tokenMatch?.[1]?.trim() || "";
  if (!githubToken) return json({ error: "Unauthorized" }, 401);

  // Requests are proxied by the trusted Vercel API. Never accept a browser
  // publishable key or a client-provided owner identity as proof of ownership.
  const userResponse = await githubRequest("/user", githubToken);
  if (!userResponse.ok) return json({ error: "GitHub server credential rejected" }, 401);
  const user = await userResponse.json().catch(() => null);
  if (user?.login !== "vladleopold") {
    return json({ error: "GitHub principal is not authorized" }, 403);
  }

  const repoResponse = await githubRequest("/repos/vladleopold/spine-link", githubToken);
  if (!repoResponse.ok) return json({ error: "GitHub repository permission check failed" }, 403);
  const repository = await repoResponse.json().catch(() => null);
  if (repository?.permissions?.push !== true && repository?.permissions?.admin !== true) {
    return json({ error: "GitHub principal cannot publish to the source repository" }, 403);
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }

  const operation = String(body.operation || "");
  if (operation !== "subscribe" && operation !== "revoke" && operation !== "revoke-uploads") {
    return json({ error: "Unsupported subscription operation" }, 400);
  }

  const sourceIds = Array.isArray(body.uploadIds) ? body.uploadIds : [];
  const uploadIds = [...new Set(sourceIds.map((value) => String(value || "").trim()))];
  if (uploadIds.length < 1 || uploadIds.length > 100 ||
      uploadIds.some((id) => !id || id.length > 220 || /[\u0000-\u001f]/.test(id))) {
    return json({ error: "Invalid upload subscription scope" }, 400);
  }

  let rpcName: string;
  let rpcBody: Record<string, unknown>;
  if (operation === "subscribe") {
    if (body.consent !== true) return json({ error: "Explicit push consent is required" }, 400);
    const purpose = String(body.consentPurpose || "");
    if (purpose !== "upload_status" && purpose !== "recovery" && purpose !== "all_updates") {
      return json({ error: "Unsupported push consent purpose" }, 400);
    }
    const subscription = body.subscription;
    if (!subscription || typeof subscription !== "object" || Array.isArray(subscription)) {
      return json({ error: "Push subscription is required" }, 400);
    }
    rpcName = "register_notification_push_subscriptions";
    rpcBody = {
      p_upload_ids: uploadIds,
      p_subscription: subscription,
      p_consent_purpose: purpose,
    };
  } else if (operation === "revoke-uploads") {
    rpcName = "revoke_notification_push_uploads";
    rpcBody = { p_upload_ids: uploadIds };
  } else {
    const endpoint = String(body.endpoint || "");
    if (!endpoint || endpoint.length > 2048 || !endpoint.startsWith("https://")) {
      return json({ error: "Invalid push endpoint" }, 400);
    }
    rpcName = "revoke_notification_push_subscriptions";
    rpcBody = { p_upload_ids: uploadIds, p_endpoint: endpoint };
  }

  const database = databaseCredentials();
  if (!database) return json({ error: "Supabase server-side credentials are unavailable" }, 503);

  const headers: Record<string, string> = {
    apikey: database.key,
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  if (database.legacyJwt) headers.Authorization = "Bearer " + database.key;

  let rpcResponse: Response;
  try {
    rpcResponse = await fetch(database.url + "/rest/v1/rpc/" + rpcName, {
      method: "POST",
      headers,
      body: JSON.stringify(rpcBody),
    });
  } catch {
    return json({ error: "Push subscription storage is unavailable" }, 503);
  }
  if (!rpcResponse.ok) {
    return json({ error: "Push subscription could not be saved" }, 502);
  }

  const count = await rpcResponse.json().catch(() => null);
  if (!Number.isInteger(count) || count < 0) {
    return json({ error: "Push subscription storage returned an invalid receipt" }, 502);
  }

  return json(operation === "subscribe"
    ? { ok: true, registeredCount: count }
    : { ok: true, revokedCount: count });
});
