const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

const SHA40 = /^[a-f0-9]{40}$/i;

async function githubRequest(path: string, token: string) {
  return fetch('https://api.github.com' + path, {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: 'Bearer ' + token,
      'X-GitHub-Api-Version': '2022-11-28',
    },
  });
}

Deno.serve(async (request: Request) => {
  if (request.method !== 'POST') {
    return json({ error: 'Method not allowed' }, 405);
  }

  const authorization = request.headers.get('authorization') || '';
  const tokenMatch = authorization.match(/^Bearer\s+(.+)$/i);
  const githubToken = tokenMatch?.[1]?.trim() || '';
  if (!githubToken) return json({ error: 'Unauthorized' }, 401);

  // The function has no public/anon write path. Only the repository owner's
  // server-held GitHub token with push permission can invoke this operation.
  const userResponse = await githubRequest('/user', githubToken);
  if (!userResponse.ok) return json({ error: 'GitHub server credential rejected' }, 401);
  const user = await userResponse.json().catch(() => null);
  if (user?.login !== 'vladleopold') return json({ error: 'GitHub principal is not authorized' }, 403);

  const repoResponse = await githubRequest('/repos/vladleopold/spine-link', githubToken);
  if (!repoResponse.ok) return json({ error: 'GitHub repository permission check failed' }, 403);
  const repository = await repoResponse.json().catch(() => null);
  if (repository?.permissions?.push !== true && repository?.permissions?.admin !== true) {
    return json({ error: 'GitHub principal cannot publish to the source repository' }, 403);
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Invalid JSON body' }, 400);
  }

  const uploadId = String(body.uploadId || '').trim();
  const commitSha = String(body.commitSha || '').trim().toLowerCase();
  const indexSha = String(body.indexSha || '').trim().toLowerCase();
  if (!uploadId || uploadId.length > 220 || /[\u0000-\u001f]/.test(uploadId) ||
      !SHA40.test(commitSha) || !SHA40.test(indexSha)) {
    return json({ error: 'files_ready requires upload ID and verified commit/index SHA values' }, 400);
  }

  type DatabaseCredentials = { url: string; key: string; legacyJwt: boolean };
  const supabaseUrl = (Deno.env.get('SUPABASE_URL') || '').replace(/\/+$/, '');
  let database: DatabaseCredentials | null = null;
  try {
    const secretKeys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}');
    const current = String(secretKeys.default || '').trim();
    if (current) database = { url: supabaseUrl, key: current, legacyJwt: false };
  } catch {
    // Fall back to the legacy JWT service-role credential only if the current key map is absent.
  }
  if (!database) {
    const legacy = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '').trim();
    if (legacy) database = { url: supabaseUrl, key: legacy, legacyJwt: true };
  }
  if (!supabaseUrl || !database) {
    return json({ error: 'Supabase server-side database credentials are unavailable' }, 503);
  }
  const headers: Record<string, string> = {
    apikey: database.key,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (database.legacyJwt) headers.Authorization = 'Bearer ' + database.key;


  const enqueueResponse = await fetch(database.url + '/rest/v1/rpc/enqueue_upload_notification', {
    method: 'POST',
    headers: {
      ...headers,
    },
    body: JSON.stringify({
      p_upload_id: uploadId,
      p_event_type: 'files_ready',
      p_payload: {},
      p_commit_receipt: { commit_sha: commitSha, index_sha: indexSha },
    }),
  });

  if (!enqueueResponse.ok) {
    const detail = (await enqueueResponse.text().catch(() => '')).slice(0, 400);
    return json({ error: 'Outbox enqueue failed', detail }, 502);
  }

  const result = await enqueueResponse.json().catch(() => null);
  const row = Array.isArray(result) ? result[0] : result;
  if (!row || typeof row !== 'object' || !row.id) {
    return json({ error: 'Outbox returned an invalid receipt' }, 502);
  }

  return json({ queued: true, id: String(row.id), status: String(row.status || 'pending') });
});
