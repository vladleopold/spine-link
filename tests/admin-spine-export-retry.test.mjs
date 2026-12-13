import test from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/github-upload.js';

test('licensed Spine export retry rejects requests without an authenticated admin session', async () => {
  const previousToken = process.env.GITHUB_TOKEN;
  const previousFetch = globalThis.fetch;
  process.env.GITHUB_TOKEN = 'test-only';
  let githubRequests = 0;
  globalThis.fetch = async () => {
    githubRequests += 1;
    throw new Error('GitHub must not be contacted before admin authorization');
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
        action: 'retry-spine-project-export',
        uploadId: 'bass_machine-2026-12-12T03-07-02-144Z',
      },
    }, response);

    assert.equal(response.statusCode, 403);
    assert.match(response.data.error, /archive administrators/i);
    assert.equal(githubRequests, 0);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousToken === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = previousToken;
  }
});

test('licensed export dispatch includes the exact index path consumed by the workflow', async () => {
  const fs = await import('node:fs');
  const api = fs.readFileSync(new URL('../api/github-upload.js', import.meta.url), 'utf8');
  const workflow = fs.readFileSync(new URL('../.github/workflows/spine-link-project-export.yml', import.meta.url), 'utf8');
  const start = api.indexOf('async function dispatchSpineProjectExport');
  const end = api.indexOf('async function dispatchSpineExportWebm', start);
  assert.ok(start >= 0 && end > start);
  const dispatch = api.slice(start, end);
  assert.match(dispatch, /indexPath:\s*cleanRepoPath\(indexPath\s*\|\|\s*''\)/);
  assert.match(workflow, /github\.event\.client_payload\.indexPath/);
  assert.match(api, /if \(action === 'retry-spine-project-export'\)/);
  assert.match(api, /isArchiveAdmin\(googlePayload\)/);
});
