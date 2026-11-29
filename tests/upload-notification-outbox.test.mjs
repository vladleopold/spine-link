import test from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/github-upload.js';

test('queues files_ready after commit using the built-in Supabase URL when optional URL variables are absent', async () => {
  const previousFetch = globalThis.fetch;
  const previousEnv = {
    GITHUB_TOKEN: process.env.GITHUB_TOKEN,
    SUPABASE_URL: process.env.SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
    SPINE_PROJECT_EXPORT_ENABLED: process.env.SPINE_PROJECT_EXPORT_ENABLED,
    SPINE_LICENSED_EXPORT_REPO: process.env.SPINE_LICENSED_EXPORT_REPO,
  };

  const commitSha = 'd'.repeat(40);
  const commitTreeSha = 'c'.repeat(40);
  const collectionTreeSha = 'e'.repeat(40);
  const indexBlobSha = 'f'.repeat(40);
  const events = [];
  let supabaseRequest;

  process.env.GITHUB_TOKEN = 'test-only-github-token';
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SPINE_PROJECT_EXPORT_ENABLED = 'true';
  process.env.SPINE_LICENSED_EXPORT_REPO = 'vladleopold/spine';

  const json = (body, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  globalThis.fetch = async (input, options = {}) => {
    const url = new URL(input);
    const method = options.method || 'GET';
    const body = options.body ? JSON.parse(options.body) : {};
    events.push({ host: url.hostname, path: url.pathname, method });

    if (url.hostname === 'api.github.com') {
      if (url.pathname.endsWith('/contents/library_02/index.json') && method === 'GET') {
        return json({
          sha: '1'.repeat(40),
          encoding: 'base64',
          content: Buffer.from('[]').toString('base64'),
        });
      }
      if (url.pathname.endsWith('/git/blobs') && method === 'POST') {
        return json({ sha: '2'.repeat(40) });
      }
      if (url.pathname.endsWith('/git/refs/heads/main') && method === 'GET') {
        return json({ object: { sha: 'a'.repeat(40) } });
      }
      if (url.pathname.endsWith('/git/commits/' + 'a'.repeat(40)) && method === 'GET') {
        return json({ tree: { sha: 'b'.repeat(40) } });
      }
      if (url.pathname.endsWith('/git/trees') && method === 'POST') {
        return json({ sha: commitTreeSha });
      }
      if (url.pathname.endsWith('/git/commits') && method === 'POST') {
        return json({
          sha: commitSha,
          tree: { sha: commitTreeSha },
          html_url: 'https://github.com/vladleopold/spine/commit/' + commitSha,
        });
      }
      if (url.pathname.endsWith('/git/refs/heads/main') && method === 'PATCH') {
        return json({ ok: true });
      }
      if (url.pathname.endsWith('/git/trees/' + commitTreeSha) && method === 'GET') {
        return json({ tree: [{ path: 'library_02', type: 'tree', sha: collectionTreeSha }] });
      }
      if (url.pathname.endsWith('/git/trees/' + collectionTreeSha) && method === 'GET') {
        return json({ tree: [{ path: 'index.json', type: 'blob', sha: indexBlobSha }] });
      }
      if (url.pathname.endsWith('/dispatches') && method === 'POST') {
        return json({ ok: true });
      }
    }

    if (url.hostname === 'sctuuheqwwylptshfqlc.supabase.co' &&
        url.pathname === '/functions/v1/notification-enqueue' && method === 'POST') {
      supabaseRequest = { url: url.href, headers: options.headers, body };
      return json({ queued: true, id: 'outbox-test-row', status: 'pending' });
    }

    throw new Error('Unexpected fetch in notification outbox test: ' + method + ' ' + url.href);
  };

  const call = async body => {
    let status;
    let data;
    const response = {
      setHeader() {},
      status(code) { status = code; return this; },
      json(value) { data = value; return this; },
    };
    await handler({
      method: 'POST',
      headers: { host: 'localhost' },
      body: {
        settings: { owner: 'vladleopold', repo: 'spine', branch: 'main', basePath: 'library_02' },
        anonymousAccount: { id: 'anon_notification_outbox_test' },
        ...body,
      },
    }, response);
    return { status, data };
  };

  try {
    const files = [
      ['hero.spine', Buffer.from('spine-source-fixture')],
      ['images/body.png', Buffer.from('texture-fixture')],
    ];
    const stagedBlobs = await Promise.all(files.map(async ([name, bytes]) => {
      const result = await call({
        action: 'stage-blob',
        uploadId: 'notification-outbox-test',
        entryId: 'notification-outbox-test',
        uploadPath: 'library_02/notification-outbox-test',
        path: 'library_02/notification-outbox-test/' + name,
        contentBase64: bytes.toString('base64'),
      });
      assert.equal(result.status, 200, JSON.stringify(result.data));
      return result.data;
    }));

    const published = await call({
      action: 'background-finalize-fast',
      uploadId: 'notification-outbox-test',
      uploadPath: 'library_02/notification-outbox-test',
      uploadedAt: '2026-11-29T00:00:00.000Z',
      entry: {
        id: 'notification-outbox-test',
        title: 'Notification outbox integration fixture',
        sourceKind: 'spine-project',
        projectFile: 'hero.spine',
        imagesRoot: 'images',
        files: files.map(([name]) => name),
      },
      stagedBlobs,
    });

    assert.equal(published.status, 200, JSON.stringify(published.data));
    assert.equal(published.data.github.commitSha, commitSha);
    assert.deepEqual(published.data.notificationQueue, {
      queued: true,
      id: 'outbox-test-row',
      status: 'pending',
    });
    assert.ok(supabaseRequest, 'the Supabase outbox function must be called');
    assert.equal(supabaseRequest.url, 'https://sctuuheqwwylptshfqlc.supabase.co/functions/v1/notification-enqueue');
    assert.equal(supabaseRequest.headers.Authorization, 'Bearer test-only-github-token');
    assert.equal(supabaseRequest.headers.apikey, undefined);
    assert.deepEqual(supabaseRequest.body, {
      uploadId: 'notification-outbox-test',
      commitSha,
      indexSha: indexBlobSha,
    });

    const branchUpdate = events.findIndex(event =>
      event.host === 'api.github.com' &&
      event.path.endsWith('/git/refs/heads/main') &&
      event.method === 'PATCH');
    const enqueue = events.findIndex(event =>
      event.host === 'sctuuheqwwylptshfqlc.supabase.co' &&
      event.path === '/functions/v1/notification-enqueue');
    assert.ok(branchUpdate >= 0 && enqueue > branchUpdate,
      'files_ready must be queued only after the GitHub branch commit is published');
  } finally {
    globalThis.fetch = previousFetch;
    for (const [key, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
