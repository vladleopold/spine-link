const SHA40 = /^[a-f0-9]{40}$/i;

export async function enqueueFilesReadyNotification({
  uploadId,
  commitSha,
  indexSha,
  env = process.env,
  fetchImpl = fetch,
}) {
  const baseUrl = String(env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const serviceKey = String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

  if (!baseUrl && !serviceKey) return { queued: false, reason: 'not_configured' };
  if (!baseUrl || !serviceKey) {
    throw new Error('Supabase outbox configuration is incomplete');
  }
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(baseUrl)) {
    throw new Error('SUPABASE_URL must be the HTTPS URL of the configured Supabase project');
  }

  const id = String(uploadId || '').trim();
  if (!id || id.length > 220 || /[\u0000-\u001f]/.test(id) ||
      !SHA40.test(String(commitSha || '')) || !SHA40.test(String(indexSha || ''))) {
    throw new Error('files_ready requires upload ID and verified GitHub commit and index blob SHA');
  }

  const response = await fetchImpl(baseUrl + '/rest/v1/rpc/enqueue_upload_notification', {
    method: 'POST',
    headers: {
      apikey: serviceKey,
      Authorization: 'Bearer ' + serviceKey,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      p_upload_id: id,
      p_event_type: 'files_ready',
      p_payload: {},
      p_commit_receipt: {
        commit_sha: String(commitSha).toLowerCase(),
        index_sha: String(indexSha).toLowerCase(),
      },
    }),
  });

  if (!response.ok) {
    const detail = (await response.text().catch(() => '')).slice(0, 500);
    throw new Error('Supabase outbox enqueue failed: ' + response.status + (detail ? ' ' + detail : ''));
  }

  const row = await response.json();
  if (!row || typeof row !== 'object' || Array.isArray(row) || !row.id) {
    throw new Error('Supabase outbox returned an invalid enqueue receipt');
  }
  return { queued: true, id: String(row.id), status: String(row.status || 'pending') };
}
