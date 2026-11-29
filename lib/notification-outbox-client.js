const SHA40 = /^[a-f0-9]{40}$/i;
const DEFAULT_SUPABASE_URL = 'https://sctuuheqwwylptshfqlc.supabase.co';

export async function enqueueFilesReadyNotification({
  uploadId,
  commitSha,
  indexSha,
  env = process.env,
  fetchImpl = fetch,
}) {
  const baseUrl = String(env.SUPABASE_URL || DEFAULT_SUPABASE_URL).trim().replace(/\/+$/, '');
  const githubToken = String(env.GITHUB_TOKEN || '').trim();

  if (!githubToken) return { queued: false, reason: 'not_configured' };
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(baseUrl)) {
    throw new Error('SUPABASE_URL must be the HTTPS URL of the configured Supabase project');
  }

  const id = String(uploadId || '').trim();
  if (!id || id.length > 220 || /[\u0000-\u001f]/.test(id) ||
      !SHA40.test(String(commitSha || '')) || !SHA40.test(String(indexSha || ''))) {
    throw new Error('files_ready requires upload ID and verified GitHub commit and index blob SHA');
  }

  const response = await fetchImpl(baseUrl + '/functions/v1/notification-enqueue', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + githubToken,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      uploadId: id,
      commitSha: String(commitSha).toLowerCase(),
      indexSha: String(indexSha).toLowerCase(),
    }),
  });

  if (!response.ok) {
    const detail = (await response.text().catch(() => '')).slice(0, 500);
    throw new Error('Supabase notification enqueue failed: ' + response.status + (detail ? ' ' + detail : ''));
  }

  const result = await response.json();
  if (!result || typeof result !== 'object' || result.queued !== true || !result.id) {
    throw new Error('Supabase notification function returned an invalid enqueue receipt');
  }
  return { queued: true, id: String(result.id), status: String(result.status || 'pending') };
}
