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

test('production outbox smoke retries only pre-commit rate limits after the upload changes', () => {
  assert.match(workflow, /retryRateLimitedE2EAction\('background-finalize-fast'/);
  assert.match(workflow, /maxAttempts:5/);
  assert.match(workflow, /maxWaitSeconds:3600/);
  assert.match(workflow, /RETRY_PRECOMMIT_FINALIZATION/);
  assert.match(workflow, /timeout-minutes: 75/);
  assert.match(workflow, /src\/upload-finalize-retry\.ts/);
  assert.match(workflow, /lib\/notification-outbox-client\.js/);
});
