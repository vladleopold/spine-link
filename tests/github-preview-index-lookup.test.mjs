import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { findRuntimeAssetDirectory, indexedFilePath, previewIndexPath, shouldRefreshPreviewIndexOnMiss } from '../lib/github-preview-index.js';

test('normalizes both legacy string file manifests and structured file records', () => {
  assert.equal(indexedFilePath('library_01/work/rig.skel'), 'library_01/work/rig.skel');
  assert.equal(indexedFilePath({ path: 'library_01/work/rig.skel', name: 'rig.skel' }), 'library_01/work/rig.skel');
  assert.equal(indexedFilePath({ name: 'rig.skel' }), 'rig.skel');
  assert.equal(indexedFilePath(null), '');
});

test('routes historical library_01 lookups to a small prefix shard', () => {
  assert.equal(previewIndexPath('library_01', 'Hero_2026'), 'library_01/preview-index/h.json');
  assert.equal(previewIndexPath('library_02', 'Arackulele'), 'library_02/index.json');
});

test('preview renderer uses compact index shards and avoids serializing the full index again', () => {
  const source = readFileSync(new URL('../api/github-preview.js', import.meta.url), 'utf8');
  assert.match(source, /previewIndexPath\(basePath, id\)/);
  assert.match(source, /indexedFilePath\(file\)/);
  assert.match(source, /Promise\.all\(\[/);
  assert.doesNotMatch(source, /JSON\.stringify\(entryRecord\.entries\)/);
});

test('direct preview discovery finds a complete runtime set inside the licensed export directory', async () => {
  const directories = new Map([
    ['library_03/licensed-e2e-probe', [
      { type: 'file', name: 'source.spine' },
      { type: 'dir', name: 'images' },
      { type: 'dir', name: 'export' },
    ]],
    ['library_03/licensed-e2e-probe/images', [
      { type: 'file', name: 'source.png' },
    ]],
    ['library_03/licensed-e2e-probe/export', [
      { type: 'file', name: 'source.json' },
      { type: 'file', name: 'source.atlas' },
      { type: 'file', name: 'source.png' },
    ]],
  ]);
  const found = await findRuntimeAssetDirectory(
    'library_03/licensed-e2e-probe',
    async path => directories.get(path) || [],
    3,
  );
  assert.equal(found, 'library_03/licensed-e2e-probe/export');
});

test('direct preview discovery does not combine runtime files from separate directories', async () => {
  const directories = new Map([
    ['library_03/split-probe', [
      { type: 'dir', name: 'skeleton' },
      { type: 'dir', name: 'atlas' },
      { type: 'dir', name: 'textures' },
    ]],
    ['library_03/split-probe/skeleton', [{ type: 'file', name: 'source.json' }]],
    ['library_03/split-probe/atlas', [{ type: 'file', name: 'source.atlas' }]],
    ['library_03/split-probe/textures', [{ type: 'file', name: 'source.png' }]],
  ]);
  const found = await findRuntimeAssetDirectory(
    'library_03/split-probe',
    async path => directories.get(path) || [],
    3,
  );
  assert.equal(found, '');
});

test('newest collection cache-miss retry uses the authoritative GitHub Contents API', () => {
  const source = readFileSync(new URL('../api/github-preview.js', import.meta.url), 'utf8');
  assert.match(
    source,
    /ttlMs:\s*0,\s*preferRaw:\s*false,\s*cacheBust:\s*true/,
    'a just-committed index must be re-read through Contents API, not stale Raw CDN',
  );
});

test('existing preview index entries use a cache-busted raw read so metadata updates become visible', () => {
  const source = readFileSync(new URL('../api/github-preview.js', import.meta.url), 'utf8');
  const lookup = source.slice(source.indexOf('const lookupPath = previewIndexPath(basePath, id)'), source.indexOf('if (!indexText && basePath === \'library_01\')'));
  assert.match(lookup, /preferRaw:\s*true/);
  assert.match(lookup, /cacheBust:\s*true/);
});

test('authoritative refresh applies to live collections after the speculative next shard', () => {
  assert.equal(shouldRefreshPreviewIndexOnMiss('library_04'), true);
  assert.equal(shouldRefreshPreviewIndexOnMiss('library_03'), true);
  assert.equal(shouldRefreshPreviewIndexOnMiss('library_02'), true);
  assert.equal(shouldRefreshPreviewIndexOnMiss('library_01'), false);
});

test('preview index lookup does not limit refresh to loop index zero', () => {
  const source = readFileSync(new URL('../api/github-preview.js', import.meta.url), 'utf8');
  assert.match(source, /shouldRefreshPreviewIndexOnMiss\(basePath\)/);
  assert.doesNotMatch(source, /!match\s*&&\s*index\s*===\s*0/);
});
