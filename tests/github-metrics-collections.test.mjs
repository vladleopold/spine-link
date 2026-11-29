import test from 'node:test';
import assert from 'node:assert/strict';
import {
  libraryCollectionFromPreviewPath,
  metricCollectionFoldersForIds,
} from '../lib/github-metrics-collections.js';

test('derives only valid library collection names from an entry preview path', () => {
  assert.equal(libraryCollectionFromPreviewPath('library_03/work-a'), 'library_03');
  assert.equal(libraryCollectionFromPreviewPath('/library_2/work-b/'), 'library_2');
  assert.equal(libraryCollectionFromPreviewPath('library/work-c'), 'library');
  assert.equal(libraryCollectionFromPreviewPath('other/work-c'), '');
  assert.equal(libraryCollectionFromPreviewPath('../library_03/work-d'), '');
  assert.equal(libraryCollectionFromPreviewPath('library_03/../work-d'), '');
});

test('resolves one collection folder per requested metric id without scanning repository root', () => {
  const folders = metricCollectionFoldersForIds(
    ['work-a', 'work-b', 'work-c', 'work-a'],
    {
      'work-a': 'library_03',
      'work-b': 'library_02',
      'work-c': 'library_03',
    },
    'library_02',
  );
  assert.deepEqual(folders, ['library_03', 'library_02']);
});

test('uses a validated fallback for entries without a per-id collection mapping', () => {
  assert.deepEqual(
    metricCollectionFoldersForIds(
      ['legacy-a', 'legacy-b'],
      { 'legacy-a': 'invalid/path' },
      'library_03',
    ),
    ['library_03'],
  );
});

test('drops unknown collection names rather than allowing arbitrary API paths', () => {
  assert.deepEqual(
    metricCollectionFoldersForIds(
      ['work-a', 'work-b'],
      { 'work-a': 'library_01/index.json', 'work-b': '../secrets' },
      '',
    ),
    [],
  );
});

test('reads only public metric snapshots when callers ask for a read-only collection list', async () => {
  const { readMetricsFromPublicCollections } = await import('../lib/github-metrics-collections.js');
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify({ entries: { 'work-a': { views: 8, likes: 2 } } }), { status: 200 });
  };
  try {
    const result = await readMetricsFromPublicCollections(
      { owner: 'vladleopold', repo: 'spine', branch: 'main' },
      ['library_03'],
    );
    assert.deepEqual(result.entries['work-a'], { views: 8, likes: 2 });
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /^https:\/\/raw\.githubusercontent\.com\/vladleopold\/spine\/main\/library_03\/metrics\.json/);
    assert.equal(calls[0].init?.headers?.Authorization, undefined);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
