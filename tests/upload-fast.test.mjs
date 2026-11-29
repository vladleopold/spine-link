import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import handler, { getGitHubContent } from '../api/github-upload.js';

test('falls back to public raw GitHub content on API rate limits and computes the canonical blob SHA', async () => {
  const previousFetch = globalThis.fetch;
  const content = Buffer.from(JSON.stringify([{ id: 'existing-entry' }]));
  const expectedSha = createHash('sha1')
    .update(Buffer.concat([Buffer.from('blob ' + content.length + '\0'), content]))
    .digest('hex');
  let apiReads = 0;
  let rawReads = 0;

  globalThis.fetch = async (url) => {
    const parsed = new URL(url);
    if (parsed.hostname === 'api.github.com') {
      apiReads++;
      return new Response(JSON.stringify({ message: 'API rate limit exceeded for user ID 8667483' }), {
        status: 403,
        headers: { 'content-type': 'application/json', 'x-ratelimit-remaining': '0' },
      });
    }
    if (parsed.hostname === 'raw.githubusercontent.com') {
      rawReads++;
      assert.equal(parsed.pathname, '/vladleopold/spine-link/main/library_02/index.json');
      return new Response(content, { status: 200 });
    }
    throw new Error('Unexpected fetch: ' + parsed.href);
  };

  try {
    const result = await getGitHubContent({
      owner: 'vladleopold', repo: 'spine-link', branch: 'main', token: 'test-only',
    }, 'library_02/index.json');
    assert.equal(apiReads, 1);
    assert.equal(rawReads, 1);
    assert.equal(result.encoding, 'base64');
    assert.equal(result.content, content.toString('base64'));
    assert.equal(result.sha, expectedSha);
    assert.deepEqual(JSON.parse(Buffer.from(result.content, 'base64').toString('utf8')), [
      { id: 'existing-entry' },
    ]);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test('does not use anonymous raw fallback for ordinary GitHub authorization failures', async () => {
  const previousFetch = globalThis.fetch;
  let rawReads = 0;
  globalThis.fetch = async (url) => {
    if (new URL(url).hostname === 'api.github.com') {
      return new Response(JSON.stringify({ message: 'Resource not accessible by integration' }), {
        status: 403,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (new URL(url).hostname === 'raw.githubusercontent.com') rawReads++;
    throw new Error('Unexpected fetch: ' + url);
  };

  try {
    await assert.rejects(
      getGitHubContent({ owner: 'vladleopold', repo: 'spine-link', branch: 'main', token: 'test-only' }, 'library_02/index.json'),
      /Storage read failed/,
    );
    assert.equal(rawReads, 0);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test('fast path uploads four Spine files concurrently and commits only once', async () => {
  const previousFetch = globalThis.fetch;
  const previousToken = process.env.GITHUB_TOKEN;
  process.env.GITHUB_TOKEN = 'test-only';
  const blobs = new Map();
  const branches = [];
  let active = 0, maxParallel = 0, commits = 0;
  const json = (data, status = 200) => new Response(JSON.stringify(data), { status });
  globalThis.fetch = async (url, options = {}) => {
    const request = new URL(url);
    const path = request.pathname;
    const method = options.method || 'GET';
    const body = options.body ? JSON.parse(options.body) : {};
    if (path.endsWith('/git/blobs') && method === 'POST') {
      active++;
      maxParallel = Math.max(maxParallel, active);
      await new Promise(resolve => setTimeout(resolve, 8));
      const bytes = Buffer.from(body.content, 'base64');
      const sha = createHash('sha1').update('blob ' + bytes.length + '\\0').update(bytes).digest('hex');
      blobs.set(sha, bytes);
      active--;
      return json({ sha });
    }
    if (path.includes('/git/blobs/') && method === 'GET') {
      const sha = path.split('/').pop();
      return blobs.has(sha) ? json({ sha, encoding: 'base64', content: blobs.get(sha).toString('base64') }) : json({}, 404);
    }
    if (path.endsWith('/git/refs/heads/main') && method === 'GET') return json({ object: { sha: 'head' } });
    if (path.endsWith('/git/commits/head')) return json({ tree: { sha: 'base-tree' } });
    if (path.endsWith('/git/trees') && method === 'POST') {
      branches.push(body.tree);
      return json({ sha: 'tree-2' });
    }
    if (path.endsWith('/git/commits') && method === 'POST') {
      commits++;
      return json({ sha: 'commit-2' });
    }
    if (path.endsWith('/git/refs/heads/main') && method === 'PATCH') return json({ ok: true });
    if (path.includes('/contents/')) return json({}, 404);
    if (path.includes('/actions/workflows/')) return json({}, 404);
    return json({}, 404);
  };
  const call = async (body) => {
    let status, data;
    const response = {
      setHeader() {},
      status(code) { status = code; return this; },
      json(value) { data = value; return this; },
    };
    await handler({
      method: 'POST', headers: { host: 'localhost' },
      body: {
        settings: { basePath: 'library_02' },
        anonymousAccount: { id: 'anon_fast_upload' },
        entryId: 'fast-project',
        uploadPath: 'library_02/fast-project',
        ...body,
      },
    }, response);
    return { status, data };
  };
  try {
    const files = [
      ['fast-project.json', Buffer.from('{"skeleton":{"spine":"4.3.26"},"bones":[{"name":"root"}]}')],
      ['fast-project.atlas', Buffer.from('texture.png\nsize:128,128\n')],
      ['texture.png', randomBytes(100_003)],
      ['texture-2.png', randomBytes(70_001)],
    ];
    const stage = await Promise.all(files.map(async ([name, bytes]) => {
      const { status, data } = await call({
        action: 'stage-blob',
        path: 'library_02/fast-project/' + name,
        contentBase64: bytes.toString('base64'),
      });
      assert.equal(status, 200, JSON.stringify(data));
      return data;
    }));
    assert.ok(maxParallel >= 2, 'staging should be parallel');
    assert.equal(commits, 0, 'no intermediate commits during staging');
    const published = await call({
      action: 'background-finalize-fast',
      uploadId: 'fast-project',
      uploadedAt: '2026-11-26T12:00:00.000Z',
      entry: { id: 'fast-project', previewPath: 'library_02/fast-project', files: files.map(([name]) => name) },
      stagedBlobs: stage,
    });
    assert.equal(published.status, 200, JSON.stringify(published.data));
    assert.equal(published.data.github.commitSha, 'commit-2', 'real commit SHA returned to uploader');
    assert.equal(commits, 1, 'exactly one commit for the whole project');
    assert.equal(published.data.files.length, 4, 'verified files returned to uploader');
    assert.deepEqual(published.data.files.map(file => file.name).sort(), files.map(([name]) => name).sort());
    const tree = branches.at(-1);
    for (const [name, bytes] of files) {
      const match = tree.find(item => item.path === 'library_02/fast-project/' + name);
      assert.ok(match, 'missing published file ' + name);
      assert.deepEqual(blobs.get(match.sha), bytes, 'binary content changed for ' + name);
    }
    // A signed receipt is scoped to its file and upload; client changes are rejected.
    const forged = { ...stage[0], path: 'library_02/fast-project/forged.json' };
    const invalid = await call({
      action: 'publish-entry', stagedBlobs: [forged],
      entry: { id: 'fast-project', previewPath: 'library_02/fast-project' },
    });
    assert.equal(invalid.status, 400);
    assert.equal(commits, 1);
    // Larger files are assembled from verified staged parts before commit.
    const source = randomBytes(125_011);
    const encoded = source.toString('base64');
    const pieces = [encoded.slice(0, 60000), encoded.slice(60000)];
    const receipts = [];
    for (const chunk of pieces) {
      const { status, data } = await call({
        action: 'stage-blob', path: 'library_02/fast-project/large.skel',
        contentBase64: chunk,
      });
      assert.equal(status, 200, JSON.stringify(data));
      receipts.push(data);
    }
    const assembled = await call({
      action: 'publish-entry',
      stagedAssemblies: [{ path: 'library_02/fast-project/large.skel', parts: receipts }],
      entry: { id: 'fast-project', previewPath: 'library_02/fast-project' },
    });
    assert.equal(assembled.status, 200, JSON.stringify(assembled.data));
    const asset = branches.at(-1).find(item => item.path.endsWith('large.skel'));
    assert.deepEqual(blobs.get(asset.sha), source);
    assert.equal(commits, 2);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousToken === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = previousToken;
  }
});

test('licensed Spine project upload dispatches directly to the public storage executor', async () => {
  const previousFetch = globalThis.fetch;
  const previousToken = process.env.GITHUB_TOKEN;
  const previousExportEnabled = process.env.SPINE_PROJECT_EXPORT_ENABLED;
  process.env.GITHUB_TOKEN = 'test-only';
  process.env.SPINE_PROJECT_EXPORT_ENABLED = 'true';
  const blobs = new Map();
  const dispatches = [];
  let commits = 0;
  const json = (data, status = 200) => new Response(JSON.stringify(data), { status });
  globalThis.fetch = async (url, options = {}) => {
    const request = new URL(url);
    const path = request.pathname;
    const method = options.method || 'GET';
    const body = options.body ? JSON.parse(options.body) : {};
    if (path.endsWith('/git/blobs') && method === 'POST') {
      const bytes = Buffer.from(body.content, 'base64');
      const sha = createHash('sha1').update('blob ' + bytes.length + '\\0').update(bytes).digest('hex');
      blobs.set(sha, bytes);
      return json({ sha });
    }
    if (path.includes('/git/blobs/') && method === 'GET') {
      const sha = path.split('/').pop();
      return blobs.has(sha) ? json({ sha, encoding: 'base64', content: blobs.get(sha).toString('base64') }) : json({}, 404);
    }
    if (path.endsWith('/git/refs/heads/main') && method === 'GET') return json({ object: { sha: 'head' } });
    if (path.endsWith('/git/commits/head')) return json({ tree: { sha: 'base-tree' } });
    if (path.endsWith('/git/trees') && method === 'POST') return json({ sha: 'tree-2' });
    if (path.endsWith('/git/commits') && method === 'POST') {
      commits++;
      return json({ sha: 'commit-2' });
    }
    if (path.endsWith('/git/refs/heads/main') && method === 'PATCH') return json({ ok: true });
    if (path.endsWith('/dispatches') && method === 'POST') {
      dispatches.push({ path, body });
      return json({}, 200);
    }
    if (path.includes('/contents/')) return json({}, 404);
    return json({}, 404);
  };
  const call = async (body) => {
    let status, data;
    const response = {
      setHeader() {},
      status(code) { status = code; return this; },
      json(value) { data = value; return this; },
    };
    await handler({
      method: 'POST', headers: { host: 'localhost' },
      body: {
        settings: { basePath: 'library_02' },
        anonymousAccount: { id: 'anon_project_upload' },
        entryId: 'project-upload',
        uploadPath: 'library_02/project-upload',
        ...body,
      },
    }, response);
    return { status, data };
  };
  try {
    const files = [
      ['hero.spine', Buffer.from('spine-source')],
      ['images/body.png', randomBytes(1024)],
    ];
    const staged = await Promise.all(files.map(async ([name, bytes]) => {
      const result = await call({
        action: 'stage-blob',
        path: 'library_02/project-upload/' + name,
        contentBase64: bytes.toString('base64'),
      });
      assert.equal(result.status, 200, JSON.stringify(result.data));
      return result.data;
    }));
    const published = await call({
      action: 'background-finalize-fast',
      uploadId: 'project-upload',
      uploadedAt: '2026-11-26T12:00:00.000Z',
      entry: {
        id: 'project-upload',
        previewPath: 'library_02/project-upload',
        sourceKind: 'spine-project',
        projectFile: 'hero.spine',
        imagesRoot: 'images',
        files: files.map(([name]) => name),
      },
      stagedBlobs: staged,
    });
    assert.equal(published.status, 200, JSON.stringify(published.data));
    assert.equal(published.data.dispatch.status, 'dispatched');
    assert.equal(commits, 1);
    assert.equal(dispatches.length, 1);
    assert.equal(dispatches[0].path, '/repos/vladleopold/spine/dispatches');
    assert.equal(dispatches[0].body.event_type, 'spine-project-export');
    assert.equal(dispatches[0].body.client_payload.uploadId, 'project-upload');
    assert.equal(dispatches[0].body.client_payload.uploadPath, 'library_02/project-upload');
    assert.equal(dispatches[0].body.client_payload.projectFile, 'hero.spine');
  } finally {
    globalThis.fetch = previousFetch;
    if (previousToken === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = previousToken;
    if (previousExportEnabled === undefined) delete process.env.SPINE_PROJECT_EXPORT_ENABLED;
    else process.env.SPINE_PROJECT_EXPORT_ENABLED = previousExportEnabled;
  }
});


test('resolves the active library once and lets a multi-file project reuse its collection path', async () => {
  const previousFetch = globalThis.fetch;
  const previousToken = process.env.GITHUB_TOKEN;
  const previousLibraryBasePath = process.env.LIBRARY_BASE_PATH;
  const previousGithubBasePath = process.env.GITHUB_BASE_PATH;
  process.env.GITHUB_TOKEN = 'test-only';
  delete process.env.LIBRARY_BASE_PATH;
  delete process.env.GITHUB_BASE_PATH;
  let rootReads = 0;
  let rawIndexReads = 0;
  const json = (data, status = 200) => new Response(JSON.stringify(data), { status });
  globalThis.fetch = async (url, options = {}) => {
    const parsed = new URL(url);
    const method = options.method || 'GET';
    if (parsed.href === 'https://api.github.com/repos/e2e-test/cache-test/contents/?ref=main') {
      rootReads++;
      return json([{ name: 'library_07', type: 'dir' }]);
    }
    if (parsed.href === 'https://raw.githubusercontent.com/e2e-test/cache-test/main/library_07/index.json') {
      rawIndexReads++;
      return new Response('[]', { status: 200 });
    }
    if (parsed.pathname.endsWith('/git/blobs') && method === 'POST') return json({ sha: 'a'.repeat(40) });
    return json({ message: 'unexpected test request: ' + parsed.href }, 404);
  };
  const call = async body => {
    let status, data;
    const response = {
      setHeader() {},
      status(code) { status = code; return this; },
      json(value) { data = value; return this; },
    };
    await handler({ method: 'POST', headers: { host: 'localhost' }, body }, response);
    return { status, data };
  };
  try {
    const resolved = await call({
      action: 'get-active-library',
      anonymousAccount: { id: 'anon_library_resolution_test' },
      settings: { owner: 'e2e-test', repo: 'cache-test', branch: 'main', basePath: '' },
    });
    assert.equal(resolved.status, 200, JSON.stringify(resolved.data));
    assert.equal(resolved.data.basePath, 'library_07');

    const staged = await call({
      action: 'stage-blob',
      anonymousAccount: { id: 'anon_library_resolution_test' },
      settings: { owner: 'e2e-test', repo: 'cache-test', branch: 'main', basePath: resolved.data.basePath },
      uploadId: 'rate-limit-test',
      entryId: 'rate-limit-test',
      uploadPath: resolved.data.basePath + '/rate-limit-test',
      path: resolved.data.basePath + '/rate-limit-test/images/texture.png',
      contentBase64: Buffer.from('texture').toString('base64'),
    });
    assert.equal(staged.status, 200, JSON.stringify(staged.data));
    assert.equal(rootReads, 1, 'active library must be resolved exactly once per import');
    assert.equal(rawIndexReads, 1, 'active library index must be checked only during resolution');
  } finally {
    globalThis.fetch = previousFetch;
    if (previousToken === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = previousToken;
    if (previousLibraryBasePath === undefined) delete process.env.LIBRARY_BASE_PATH;
    else process.env.LIBRARY_BASE_PATH = previousLibraryBasePath;
    if (previousGithubBasePath === undefined) delete process.env.GITHUB_BASE_PATH;
    else process.env.GITHUB_BASE_PATH = previousGithubBasePath;
  }
});


test('write-preflight reads never trust public raw CDN when GitHub API is rate limited', async () => {
  const previousFetch = globalThis.fetch;
  let apiReads = 0;
  let rawReads = 0;
  globalThis.fetch = async (url) => {
    const parsed = new URL(url);
    if (parsed.hostname === 'api.github.com') {
      apiReads++;
      return new Response(JSON.stringify({ message: 'API rate limit exceeded' }), {
        status: 403,
        headers: { 'content-type': 'application/json', 'x-ratelimit-remaining': '0', 'retry-after': '120' },
      });
    }
    if (parsed.hostname === 'raw.githubusercontent.com') {
      rawReads++;
      return new Response('stale cached content', { status: 200 });
    }
    throw new Error('Unexpected fetch: ' + parsed.href);
  };

  try {
    await assert.rejects(
      getGitHubContent({
        owner: 'vladleopold', repo: 'spine-link', branch: 'main', token: 'test-only',
      }, 'library_02/upload/images/portal-flare1.png', { allowPublicFallback: false }),
      (error) => {
        assert.equal(error.statusCode, 429);
        assert.equal(error.retryAfter, 120);
        return true;
      },
    );
    assert.equal(apiReads, 1);
    assert.equal(rawReads, 0, 'write preflight must not use a potentially stale CDN object SHA');
  } finally {
    globalThis.fetch = previousFetch;
  }
});
