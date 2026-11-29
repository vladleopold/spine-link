import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectPrivateSpineExportRun } from '../lib/spine-export-run-status.js';

const uploadId = 'upload-2026-11-29T13-50-00Z';
const dispatchedAt = Date.parse('2026-11-29T13:50:00Z');
const root = 'https://api.github.com/repos/vladleopold/3Spine-core';
const response = (value, status = 200) => new Response(JSON.stringify(value), { status });

function runRecord(overrides = {}) {
  return {
    id: 123,
    event: 'repository_dispatch',
    path: '.github/workflows/recover-yanshi-spine-export.yml',
    display_title: 'Licensed Spine export ' + uploadId,
    status: 'completed',
    conclusion: 'failure',
    created_at: '2026-11-29T13:50:01Z',
    ...overrides,
  };
}

test('detects the exact private export run that failed before GitHub allocated a runner', async () => {
  const calls = [];
  const result = await inspectPrivateSpineExportRun({
    token: 'test-only',
    repository: 'vladleopold/3Spine-core',
    uploadId,
    dispatchedAt,
    sleep: async () => {},
    fetchImpl: async url => {
      calls.push(String(url));
      if (String(url).startsWith(root + '/actions/runs?')) {
        return response({ workflow_runs: [runRecord()] });
      }
      if (String(url) === root + '/actions/runs/123/jobs?per_page=50') {
        return response({ jobs: [{
          status: 'completed',
          conclusion: 'failure',
          runner_id: 0,
          steps: [],
        }] });
      }
      return response({ message: 'unexpected request' }, 404);
    },
  });

  assert.equal(result.status, 'runner-unavailable');
  assert.equal(result.runId, 123);
  assert.equal(calls.length, 2);
});

test('does not mark an assigned runner as unavailable when conversion actually ran', async () => {
  const result = await inspectPrivateSpineExportRun({
    token: 'test-only',
    repository: 'vladleopold/3Spine-core',
    uploadId,
    dispatchedAt,
    fetchImpl: async url => String(url).startsWith(root + '/actions/runs?')
      ? response({ workflow_runs: [runRecord()] })
      : response({ jobs: [{
          status: 'completed',
          conclusion: 'failure',
          runner_id: 77,
          steps: [{ name: 'Checkout', conclusion: 'success' }],
        }] }),
  });
  assert.equal(result.status, 'failed');
});

test('leaves a running private export pending', async () => {
  const result = await inspectPrivateSpineExportRun({
    token: 'test-only',
    repository: 'vladleopold/3Spine-core',
    uploadId,
    dispatchedAt,
    fetchImpl: async () => response({ workflow_runs: [runRecord({ status: 'in_progress', conclusion: null })] }),
  });
  assert.equal(result.status, 'running');
});

test('ignores an unrelated upload run and does not confuse parallel projects', async () => {
  let calls = 0;
  const result = await inspectPrivateSpineExportRun({
    token: 'test-only',
    repository: 'vladleopold/3Spine-core',
    uploadId,
    dispatchedAt,
    attempts: 2,
    delayMs: 0,
    sleep: async () => {},
    fetchImpl: async () => {
      calls += 1;
      return response({ workflow_runs: [runRecord({ display_title: 'Licensed Spine export another-upload' })] });
    },
  });
  assert.equal(result.status, 'not-found');
  assert.equal(calls, 2);
});

test('fails open for monitoring when Actions read access is unavailable', async () => {
  const result = await inspectPrivateSpineExportRun({
    token: 'test-only',
    repository: 'vladleopold/3Spine-core',
    uploadId,
    dispatchedAt,
    fetchImpl: async () => response({ message: 'Resource not accessible' }, 403),
  });
  assert.equal(result.status, 'unavailable');
  assert.equal(result.httpStatus, 403);
});

test('rejects malformed private repository and upload identifiers', async () => {
  const result = await inspectPrivateSpineExportRun({
    token: 'test-only',
    repository: 'bad/repo/extra',
    uploadId,
  });
  assert.equal(result.status, 'unavailable');
});
