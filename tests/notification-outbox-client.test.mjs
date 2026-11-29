import test from 'node:test';
import assert from 'node:assert/strict';
import { enqueueFilesReadyNotification } from '../lib/notification-outbox-client.js';

test('does not attempt notification writes when the existing server GitHub token is absent', async () => {
  let calls = 0;
  const result = await enqueueFilesReadyNotification({
    uploadId: 'upload-1',
    commitSha: 'a'.repeat(40),
    indexSha: 'b'.repeat(40),
    env: {},
    fetchImpl: async () => { calls += 1; throw new Error('must not call fetch'); },
  });
  assert.deepEqual(result, { queued: false, reason: 'not_configured' });
  assert.equal(calls, 0);
});

test('queues files_ready with the verified commit and index blob receipt', async () => {
  let request;
  const result = await enqueueFilesReadyNotification({
    uploadId: 'upload-1',
    commitSha: 'a'.repeat(40),
    indexSha: 'b'.repeat(40),
    env: { SUPABASE_URL: 'https://example.supabase.co', GITHUB_TOKEN: 'github-server-token' },
    fetchImpl: async (url, options) => {
      request = { url, options };
      return new Response(JSON.stringify({ id: 'outbox-1', status: 'pending' }), { status: 200 });
    },
  });
  assert.equal(result.queued, true);
  assert.equal(request.url, 'https://example.supabase.co/functions/v1/notification-enqueue');
  assert.equal(request.options.headers.apikey, undefined);
  assert.equal(request.options.headers.Authorization, 'Bearer github-server-token');
  assert.deepEqual(JSON.parse(request.options.body), {
    p_upload_id: 'upload-1',
    p_event_type: 'files_ready',
    p_payload: {},
    p_commit_receipt: { commit_sha: 'a'.repeat(40), index_sha: 'b'.repeat(40) },
  });
});

test('rejects invalid or missing commit receipts before making a network request', async () => {
  let calls = 0;
  await assert.rejects(
    enqueueFilesReadyNotification({
      uploadId: 'upload-1',
      commitSha: 'not-a-sha',
      indexSha: 'b'.repeat(40),
      env: { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'server-secret' },
      fetchImpl: async () => { calls += 1; return new Response('{}'); },
    }),
    /verified GitHub commit and index blob SHA/,
  );
  assert.equal(calls, 0);
});

test('surfaces Supabase function failures so callers cannot report a queued event', async () => {
  await assert.rejects(
    enqueueFilesReadyNotification({
      uploadId: 'upload-1',
      commitSha: 'a'.repeat(40),
      indexSha: 'b'.repeat(40),
      env: { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'server-secret' },
      fetchImpl: async () => new Response('database unavailable', { status: 503 }),
    }),
    /Supabase notification enqueue failed: 503/,
  );
});
