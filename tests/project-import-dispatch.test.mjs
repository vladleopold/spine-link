import test from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/github-upload.js';

test('update-index routes proprietary .spine projects to the licensed editor exporter', async () => {
  const previousFetch = globalThis.fetch;
  const previousToken = process.env.GITHUB_TOKEN;
  const previousExportRepository = process.env.SPINE_LICENSED_EXPORT_REPO;
  process.env.GITHUB_TOKEN = 'test-only';
  delete process.env.SPINE_LICENSED_EXPORT_REPO;

  const dispatches = [];
  const commits = [];
  let indexedEntries = [];
  const indexPath = '/repos/e2e-test/project-dispatch/contents/library_02/index.json';
  const json = (value, status = 200) => new Response(JSON.stringify(value), { status });

  globalThis.fetch = async (url, options = {}) => {
    const request = new URL(url);
    const method = options.method || 'GET';
    if (request.pathname === indexPath && method === 'GET') {
      return json({
        sha: 'index-before',
        encoding: 'base64',
        content: Buffer.from(JSON.stringify(indexedEntries), 'utf8').toString('base64'),
      });
    }
    if (request.pathname === indexPath && method === 'PUT') {
      const body = JSON.parse(options.body);
      commits.push(body);
      indexedEntries = JSON.parse(Buffer.from(body.content, 'base64').toString('utf8'));
      return json({ content: { sha: 'index-after' }, commit: { sha: 'commit-after' } });
    }
    if (request.pathname === '/repos/e2e-test/project-dispatch/dispatches' && method === 'POST') {
      dispatches.push(JSON.parse(options.body));
      return json({});
    }
    return json({ message: 'Unexpected request ' + method + ' ' + request.pathname }, 404);
  };

  const request = async (entry) => {
    let status = 0;
    let data = null;
    const response = {
      setHeader() {},
      status(code) { status = code; return this; },
      json(value) { data = value; return this; },
    };
    await handler({
      method: 'POST',
      headers: { host: 'localhost' },
      body: {
        action: 'update-index',
        settings: {
          owner: 'e2e-test',
          repo: 'project-dispatch',
          branch: 'main',
          basePath: 'library_02',
        },
        anonymousAccount: { id: 'anon_project_dispatch_test' },
        entry,
        dataScience: { enabled: false },
      },
    }, response);
    return { status, data };
  };

  try {
    const uploading = await request({
      id: 'project-dispatch-test',
      previewPath: 'library_02/project-dispatch-test',
      sourceKind: 'spine-project',
      projectFile: 'hero.spine',
      imagesRoot: 'images',
      files: ['hero.spine', 'images/body.png'],
      conversionStatus: 'uploading',
    });

    assert.equal(uploading.status, 200, JSON.stringify(uploading.data));
    assert.equal(uploading.data.dispatch?.status, 'not-dispatched');
    assert.equal(dispatches.length, 0, 'an incomplete upload must not start the licensed editor');

    const project = await request({
      id: 'project-dispatch-test',
      previewPath: 'library_02/project-dispatch-test',
      sourceKind: 'spine-project',
      projectFile: 'hero.spine',
      imagesRoot: 'images',
      files: ['hero.spine', 'images/body.png'],
      conversionStatus: 'pending',
    });

    assert.equal(project.status, 200, JSON.stringify(project.data));
    assert.equal(project.data.dispatch?.status, 'dispatched');
    assert.equal(dispatches.length, 1);
    assert.equal(dispatches[0].event_type, 'spine-project-export');
    assert.deepEqual(dispatches[0].client_payload, {
      uploadId: 'project-dispatch-test',
      uploadPath: 'library_02/project-dispatch-test',
      indexPath: 'library_02/index.json',
      projectFile: 'hero.spine',
      imagesRoot: 'images',
      editorVersion: '4.3.26',
      origin: 'https://localhost',
    });
    assert.equal(commits.length, 2, 'uploading and pending states are both persisted');
    const duplicatePending = await request({
      id: 'project-dispatch-test',
      previewPath: 'library_02/project-dispatch-test',
      sourceKind: 'spine-project',
      projectFile: 'hero.spine',
      imagesRoot: 'images',
      files: ['hero.spine', 'images/body.png'],
      conversionStatus: 'pending',
    });
    assert.equal(duplicatePending.status, 200, JSON.stringify(duplicatePending.data));
    assert.equal(duplicatePending.data.dispatch?.status, 'not-dispatched');
    assert.equal(dispatches.length, 1, 'already-queued pending entries must not dispatch a duplicate worker');
  } finally {
    globalThis.fetch = previousFetch;
    if (previousToken === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = previousToken;
    if (previousExportRepository === undefined) delete process.env.SPINE_LICENSED_EXPORT_REPO;
    else process.env.SPINE_LICENSED_EXPORT_REPO = previousExportRepository;
  }
});

test('update-index keeps runtime Spine entries on the WebM renderer workflow', async () => {
  const previousFetch = globalThis.fetch;
  const previousToken = process.env.GITHUB_TOKEN;
  const previousExportRepository = process.env.SPINE_LICENSED_EXPORT_REPO;
  process.env.GITHUB_TOKEN = 'test-only';
  delete process.env.SPINE_LICENSED_EXPORT_REPO;

  const dispatches = [];
  const indexPath = '/repos/e2e-test/runtime-dispatch/contents/library_02/index.json';
  const json = (value, status = 200) => new Response(JSON.stringify(value), { status });

  globalThis.fetch = async (url, options = {}) => {
    const request = new URL(url);
    const method = options.method || 'GET';
    if (request.pathname === indexPath && method === 'GET') {
      return json({
        sha: 'index-before',
        encoding: 'base64',
        content: Buffer.from('[]', 'utf8').toString('base64'),
      });
    }
    if (request.pathname === indexPath && method === 'PUT') return json({ commit: { sha: 'commit-after' } });
    if (request.pathname === '/repos/e2e-test/runtime-dispatch/dispatches' && method === 'POST') {
      dispatches.push(JSON.parse(options.body));
      return json({});
    }
    return json({ message: 'Unexpected request ' + method + ' ' + request.pathname }, 404);
  };

  const response = {
    statusCode: 0,
    data: null,
    setHeader() {},
    status(code) { this.statusCode = code; return this; },
    json(value) { this.data = value; return this; },
  };

  try {
    await handler({
      method: 'POST',
      headers: { host: 'localhost' },
      body: {
        action: 'update-index',
        settings: {
          owner: 'e2e-test',
          repo: 'runtime-dispatch',
          branch: 'main',
          basePath: 'library_02',
        },
        anonymousAccount: { id: 'anon_runtime_dispatch_test' },
        entry: {
          id: 'runtime-dispatch-test',
          previewPath: 'library_02/runtime-dispatch-test',
          sourceKind: 'runtime-export',
          skeleton: 'hero.json',
          atlas: 'hero.atlas',
          animations: ['idle'],
        },
        dataScience: { enabled: false },
      },
    }, response);

    assert.equal(response.statusCode, 200, JSON.stringify(response.data));
    assert.equal(dispatches.length, 1);
    assert.equal(dispatches[0].event_type, 'spine-export-webm');
  } finally {
    globalThis.fetch = previousFetch;
    if (previousToken === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = previousToken;
    if (previousExportRepository === undefined) delete process.env.SPINE_LICENSED_EXPORT_REPO;
    else process.env.SPINE_LICENSED_EXPORT_REPO = previousExportRepository;
  }
});
