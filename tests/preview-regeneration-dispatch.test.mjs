import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../api/github-upload.js', import.meta.url), 'utf8');

test('republishing an existing ready entry still dispatches a fresh WebM export', () => {
  assert.match(source, /const dispatch = await dispatchSpineExportWebm\(settings, nextEntry, origin\);/);
  assert.doesNotMatch(source, /existingEntry\?\.webmStatus\s*===?\s*['"]ready['"]\s*\?\s*null/);
  assert.doesNotMatch(source, /!existingEntry\s*\|\|\s*existingEntry\.webmStatus\s*!==\s*['"]ready['"]/);
});

test('finalized chunked republishing cannot use stale ready metadata to skip export', () => {
  assert.match(source, /if \(finalize && nextEntry\)\s*\{\s*dispatch = await dispatchSpineExportWebm\(settings, nextEntry, origin\);\s*notificationQueue = await enqueueFilesReadyAfterCommit\(/);
});
