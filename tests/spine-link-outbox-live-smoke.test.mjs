import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { retryRateLimitedE2EAction } from '../scripts/lib/e2e-rate-limit-retry.mjs';

const workflow = fs.readFileSync('.github/workflows/spine-link-project-ingest-e2e.yml', 'utf8');

test('production project-ingest smoke asserts a durable files_ready outbox receipt', () => {
  assert.match(workflow, /assert\.equal\(result\.notificationQueue\?\.queued,true/);
  assert.match(workflow, /notificationQueue\?\.id/);
  assert.match(workflow, /notificationQueue\?\.status,'pending'/);
  assert.match(workflow, /FILES_READY_OUTBOX_RECEIPT/);
});

test('outbox smoke uses an isolated hidden testOnly project without starting a licensed export', () => {
  assert.match(workflow, /testOnly:true/);
  assert.match(workflow, /hiddenFromPublicLibrary:true/);
  assert.match(workflow, /delete-entry/);
  assert.match(workflow, /finally\s*\{/);
  assert.doesNotMatch(workflow, /SPINE_LICENSE|VAPID_PRIVATE_KEY|RESEND_API_KEY|SENDGRID_API_KEY/);
});

test('hidden smoke fixtures are not expected to expose a public project page', () => {
  assert.match(workflow, /hiddenFromPublicLibrary:true/);
  assert.match(workflow, /assert\.equal\(page\.status,404/);
});

test('live outbox acceptance runs only from a trusted main push or manual dispatch', () => {
  assert.match(workflow, /^  push:\n    branches: \[main\]/m);
  assert.match(workflow, /^  workflow_dispatch:/m);
  assert.doesNotMatch(workflow, /^  pull_request:/m);
  assert.match(workflow, /permissions:\n  contents: read/m);
});

test('caps cumulative wait across repeated rate-limit responses', async () => {
  let calls = 0;
  const sleeps = [];
  await assert.rejects(
    retryRateLimitedE2EAction('background-finalize-fast', async () => {
      calls++;
      return {
        status: 429,
        ok: false,
        data: {
          error: 'Storage read failed for library_02/index.json: 403 (API rate limit exceeded)',
          retryAfter: calls === 1 ? 1100 : 1000,
        },
      };
    }, {
      maxAttempts: 5,
      maxWaitSeconds: 1800,
      sleep: async ms => sleeps.push(ms),
    }),
    /automatic retry budget exhausted/,
  );
  assert.equal(calls, 2);
  assert.deepEqual(sleeps, [1_100_000]);
});

test('honours a primary GitHub rate-limit reset slightly longer than one hour', async () => {
  let calls = 0;
  const sleeps = [];
  const result = await retryRateLimitedE2EAction('background-finalize-fast', async () => {
    calls++;
    if (calls === 1) {
      return {
        status: 429,
        ok: false,
        data: {
          error: 'Storage read failed for library_02/index.json: 403 (API rate limit exceeded)',
          retryAfter: 3901,
        },
      };
    }
    return { status: 200, ok: true, data: { ok: true, commitSha: 'verified' } };
  }, {
    maxAttempts: 5,
    maxWaitSeconds: 4500,
    sleep: async ms => sleeps.push(ms),
  });

  assert.deepEqual(result, { ok: true, commitSha: 'verified' });
  assert.equal(calls, 2);
  assert.deepEqual(sleeps, [3_901_000]);
});

test('per-action collection settings override the workflow default', () => {
  assert.match(workflow, /settings:body\?\.settings\?\?settings/);
  assert.ok(workflow.includes("const collectionSettings={...settings,basePath:collectionBasePath};"));
  assert.ok(workflow.includes("action:'get-entry'"));
  assert.ok(workflow.includes('settings:collectionSettings'));
});

test('failed production smoke always attempts to delete its published fixture', () => {
  assert.match(workflow, /if\(published&&!deleted\)\s*\{[^]*action:'delete-entry'/);
  assert.match(workflow, /Unable to delete failed test upload/);
  assert.match(workflow, /update-entry-visibility/);
});

test('production outbox smoke has a full primary-rate-limit reset budget', () => {
  assert.match(workflow, /retryRateLimitedE2EAction\('background-finalize-fast'/);
  assert.match(workflow, /maxAttempts:5/);
  assert.match(workflow, /maxWaitSeconds:4500/);
  assert.match(workflow, /RETRY_PRECOMMIT_FINALIZATION/);
  assert.match(workflow, /timeout-minutes: 100/);
  assert.match(workflow, /src\/upload-finalize-retry\.ts/);
  assert.match(workflow, /lib\/notification-outbox-client\.js/);
});
