import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const uploadApi = read('api/github-upload.js');
const metricsClient = read('public/spine-metrics.js');
const previewApi = read('api/github-preview.js');
const archiveApi = read('api/github-archive.js');
const libraryApi = read('api/github-library.js');
const app = read('src/SpineApp.tsx');
const home = read('src/main.tsx');

test('metric event writes use the caller-supplied shard without scanning repository indexes', () => {
  const start = uploadApi.indexOf('async function metricsPathForEntry');
  const end = uploadApi.indexOf('/** Read only the collections represented', start);
  assert.ok(start >= 0 && end > start);
  const resolver = uploadApi.slice(start, end);
  assert.match(resolver, /isLibraryCollectionName\(requestedCollectionBasePath\)/);
  assert.match(resolver, /joinRepoPath\(collection \|\| settings\.basePath, 'metrics\.json'\)/);
  assert.doesNotMatch(resolver, /collectionFoldersWithIndex|getGitHubContent/);
});

test('get-metrics reads only explicitly mapped public shards from raw GitHub', () => {
  assert.match(uploadApi, /readMetricsFromPublicCollections\(settings, folders\)/);
  assert.match(uploadApi, /body\?\.collectionBasePaths \|\| \{\}/);
  assert.match(uploadApi, /const isMetricsRequest = action === 'get-metrics' \|\| action === 'track-metric'/);
  assert.match(uploadApi, /isMetricsRequest \? DEFAULT_BASE_PATH_PREFIX \+ '02' : await newestLibraryBasePath/);
});

test('shared metrics client sends per-entry collection paths for reads, likes and views', () => {
  assert.match(metricsClient, /function collectionBasePathsFor\(ids\)/);
  assert.match(metricsClient, /collectionBasePaths,/);
  assert.match(metricsClient, /collectionBasePath,/);
  assert.ok(metricsClient.includes('dataset.metricBasePath'));
  assert.match(metricsClient, /action: "track-metric"/);
});

test('individual player and archive pages embed the current entry collection in metrics config', () => {
  assert.match(previewApi, /collectionBasePath: \$\{JSON\.stringify\(libraryCollectionFromPreviewPath\(entry\?\.previewPath \|\| uploadPath\)\)\}/);
  assert.match(archiveApi, /collectionBasePath: libraryCollectionFromPreviewPath\(entry\?\.previewPath \|\| ''\)/);
  assert.match(archiveApi, /data-metric-base-path/);
  assert.match(libraryApi, /data-metric-base-path/);
});

test('React library and home-feed likes pass the collection shard to the upload API', () => {
  assert.match(app, /const collectionBasePaths: Record<string, string> =/);
  assert.match(app, /collectionBasePaths,/);
  assert.match(app, /collectionBasePath: \/\^library/);
  assert.match(home, /collectionBasePath\?: string/);
  assert.match(home, /collectionBasePath: entry\.collectionBasePath \|\| ''/);
  assert.match(archiveApi, /collectionBasePath: libraryCollectionFromPreviewPath\(entry\?\.previewPath \|\| ''\)/);
});
