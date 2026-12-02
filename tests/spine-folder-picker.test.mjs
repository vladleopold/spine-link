import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8');

test('homepage exposes a dedicated multi-file directory picker', () => {
  assert.match(source, /id="spine-choose-folder"/);
  assert.match(source, /data-folder-input[^>]*webkitdirectory[^>]*directory[^>]*multiple/);
  assert.match(source, /id="home-drop-zone"/);
});

test('folder picker and ordinary file picker use the same staged import pipeline', () => {
  assert.match(source, /folderInput\?\.addEventListener\("change"/);
  assert.match(source, /processHomeSelectedFiles\(files\)/);
  assert.match(source, /bootFileInput\?\.addEventListener\("change", handleBootFileInput\)/);
  assert.match(source, /void processHomeSelectedFiles\(files\)/);
});

test('unsupported directory pickers fall back to multi-file selection', () => {
  assert.match(source, /"webkitdirectory" in \(folderInput as unknown as Record<string, unknown>\)/);
  assert.match(source, /folderInput\.removeAttribute\("webkitdirectory"\)/);
  assert.match(source, /Choose multiple files/);
  assert.match(source, /complete set of files together or choose a ZIP archive/);
});

test('folder selection is not uploaded before runtime bundle validation succeeds', () => {
  const start = source.indexOf('async function processHomeSelectedFiles');
  const end = source.indexOf('function acceptHomeDroppedFiles', start);
  const pipeline = source.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.match(pipeline, /inspectSpineRuntimeBundle\(pendingRuntimeFiles\)/);
  assert.match(pipeline, /check\.status === "ready"/);
  assert.match(pipeline, /startBackgroundUpload\(complete\)/);
  assert.ok(pipeline.indexOf('check.status === "ready"') < pipeline.indexOf('startBackgroundUpload(complete)'));
});
