const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "public, max-age=300, stale-while-revalidate=300",
    },
  });

function databaseCredentials(): { url: string; key: string; legacyJwt: boolean } | null {
  const url = (Deno.env.get("SUPABASE_URL") || "").replace(/\/+$/, "");
  if (!url) return null;
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
    const current = String(keys.default || "").trim();
    if (current) return { url, key: current, legacyJwt: false };
  } catch {
    // Fall back to legacy JWT credentials when the named-key map is absent.
  }
  const legacy = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "").trim();
  return legacy ? { url, key: legacy, legacyJwt: true } : null;
}

Deno.serve(async (request: Request) => {
  if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);
  const database = databaseCredentials();
  if (!database) return json({ error: "Public key is not configured" }, 503);

  const headers: Record<string, string> = {
    apikey: database.key,
    Accept: "application/json",
  };
  if (database.legacyJwt) headers.Authorization = "Bearer " + database.key;

  let response: Response;
  try {
    response = await fetch(database.url + "/rest/v1/rpc/get_notification_vapid_public_key", {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: "{}",
    });
  } catch {
    return json({ error: "Public key lookup is unavailable" }, 503);
  }
  if (!response.ok) return json({ error: "Public key lookup failed" }, 503);
  const key = await response.json().catch(() => null);
  if (typeof key !== "string" || !/^[A-Za-z0-9_-]{87}$/.test(key)) {
    return json({ error: "Public key is not configured" }, 503);
  }
  return json({ publicKey: key });
});
