import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findMissingWebmPreviewIds } from '../scripts/find-missing-webm-previews.mjs';

const signature = Buffer.from([0x1a, 0x45, 0xdf, 0xa3]);

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'spine-preview-audit-'));
  fs.mkdirSync(path.join(root, 'library_01'), { recursive: true });
  return {
    root,
    writeIndex(entries) {
      fs.writeFileSync(path.join(root, 'library_01', 'index.json'), JSON.stringify(entries));
    },
    writeWebm(relative) {
      const target = path.join(root, relative);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, Buffer.concat([signature, Buffer.alloc(32, 1)]));
    },
    cleanup() { fs.rmSync(root, { recursive: true, force: true }); },
  };
}

test('finds entries marked ready when their actual WebM file is missing', () => {
  const f = fixture();
  try {
    f.writeIndex([{ id: 'lost-preview', webmStatus: 'ready', webmPreviewPath: 'library_01/lost-preview/lost-preview-preview.webm' }]);
    assert.deepEqual(findMissingWebmPreviewIds(f.root), ['lost-preview']);
  } finally { f.cleanup(); }
});

test('accepts a non-empty EBML WebM referenced by the public asset URL', () => {
  const f = fixture();
  try {
    f.writeWebm('library_01/healthy/healthy-preview-low.webm');
    f.writeIndex([{ id: 'healthy', webmStatus: 'ready', webmPreviewLow: 'https://spine-link.vercel.app/assets/library_01/healthy/healthy-preview-low.webm' }]);
    assert.deepEqual(findMissingWebmPreviewIds(f.root), []);
  } finally { f.cleanup(); }
});

test('treats zero-byte and non-WebM files as missing', () => {
  const f = fixture();
  try {
    fs.mkdirSync(path.join(f.root, 'library_01', 'empty'), { recursive: true });
    fs.writeFileSync(path.join(f.root, 'library_01', 'empty', 'empty.webm'), Buffer.alloc(0));
    fs.mkdirSync(path.join(f.root, 'library_01', 'fake'), { recursive: true });
    fs.writeFileSync(path.join(f.root, 'library_01', 'fake', 'fake.webm'), 'not a webm');
    f.writeIndex([
      { id: 'empty', webmPreviewPath: 'library_01/empty/empty.webm' },
      { id: 'fake', webmPreview: '/assets/library_01/fake/fake.webm' },
    ]);
    assert.deepEqual(findMissingWebmPreviewIds(f.root), ['empty', 'fake']);
  } finally { f.cleanup(); }
});

test('scans every sharded library collection and deduplicates IDs', () => {
  const f = fixture();
  try {
    fs.mkdirSync(path.join(f.root, 'library_02'), { recursive: true });
    f.writeIndex([{ id: 'repeat' }, { id: 'repeat' }]);
    fs.writeFileSync(path.join(f.root, 'library_02', 'index.json'), JSON.stringify([{ id: 'second-shard' }]));
    assert.deepEqual(findMissingWebmPreviewIds(f.root), ['repeat', 'second-shard']);
  } finally { f.cleanup(); }
});

test('re-dispatches a valid WebM when the index still marks its preview blocked', () => {
  const f = fixture();
  try {
    f.writeWebm('library_01/stale-status/stale-status-preview.webm');
    f.writeIndex([{
      id: 'stale-status',
      webmStatus: 'ready',
      previewStatus: 'blocked-poster-load-failed',
      webmPreviewPath: 'library_01/stale-status/stale-status-preview.webm',
    }]);
    assert.deepEqual(findMissingWebmPreviewIds(f.root), ['stale-status']);
  } finally { f.cleanup(); }
});

test('re-dispatches a valid WebM when webmStatus is stale or absent', () => {
  const f = fixture();
  try {
    f.writeWebm('library_01/stale-webm-status/stale.webm');
    f.writeIndex([{ id: 'stale-webm-status', webmPreviewPath: 'library_01/stale-webm-status/stale.webm', webmStatus: 'blocked' }]);
    assert.deepEqual(findMissingWebmPreviewIds(f.root), ['stale-webm-status']);
  } finally { f.cleanup(); }
});
