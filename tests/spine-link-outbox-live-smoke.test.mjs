import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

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
