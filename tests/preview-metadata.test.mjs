import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { indexedFilePath, previewIndexPath, shouldRefreshPreviewIndexOnMiss } from '../lib/github-preview-index.js';
const source=fs.readFileSync(new URL('../api/github-preview.js',import.meta.url),'utf8');
const snippet=source.slice(source.indexOf('async function resolveEntryRecord('),source.indexOf('export default async function handler('));
const entry={id:'legacy-work',previewPath:'legacy-work',allAnimationPreviews:{idle:{mp4Preview:'https://example.test/idle.mp4'}}};
const resolve=new Function('cleanRepoPath','libraryCollectionPaths','githubText','previewIndexPath','joinRepoPath','githubList','shouldRefreshPreviewIndexOnMiss',snippet+';return resolveEntryRecord;')(
  v=>String(v||'').split('/').filter(Boolean).join('/'),
  async()=>['library','library_02'],
  async(_settings,path)=>JSON.stringify(path==='library_02/index.json'?[entry]:[]),
  previewIndexPath,
  (...parts)=>parts.filter(Boolean).join('/'),
  async()=>[],
  shouldRefreshPreviewIndexOnMiss
);
test('root-level assets retain collection metadata and Download exports',async()=>{
 const found=await resolve({},'legacy-work');assert.equal(found.basePath,'library_02');assert.equal(found.previewPath,'legacy-work');assert.equal(found.entry.allAnimationPreviews.idle.mp4Preview,'https://example.test/idle.mp4');
});


test('restored pre-rotation archive works also resolve from /p links', async () => {
  const recoveryStart = source.indexOf('async function resolveEntryRecord(');
  const recoveryEnd = source.indexOf('// The asset directory', recoveryStart);
  const recoverySnippet = source.slice(recoveryStart, recoveryEnd).trim();
  const recoveredIds = [
    '1036_1-2026-07-24T21-06-04-535Z',
    '8000021-2026-07-02T04-52-57-380Z',
    '8000021-2026-07-02T04-43-24-403Z',
  ];
  const snapshot = recoveredIds.map((id) => ({
    id,
    previewPath: `library/${id}`,
    thumbnail: `https://spine-link.vercel.app/assets/library/${id}/preview.webp`,
    sourceProof: { github: { previewPath: `library/${id}` } },
    files: ['skeleton-folder'],
  }));
  const snapshotRef = 'f4e51c6c420d4ff1f4d2028c12492b04153cc862';
  const snapshotReads = [];
  const resolveRecovered = new Function(
    'cleanRepoPath',
    'libraryCollectionPaths',
    'githubText',
    'previewIndexPath',
    'joinRepoPath',
    'githubList',
    'shouldRefreshPreviewIndexOnMiss',
    `${recoverySnippet}; return resolveEntryRecord;`,
  )(
    (value) => String(value || '').split('/').filter(Boolean).join('/'),
    async () => ['library_02', 'library_01'],
    async (settings, path) => {
      if (settings.branch === snapshotRef && path === 'library/index.json') {
        snapshotReads.push(path);
        return JSON.stringify(snapshot);
      }
      return '[]';
    },
    previewIndexPath,
    (...parts) => parts.filter(Boolean).join('/'),
    async () => [],
    shouldRefreshPreviewIndexOnMiss,
  );
  for (const id of recoveredIds) {
    const found = await resolveRecovered({ branch: 'main', basePath: 'library' }, id);
    assert.equal(found?.basePath, 'library_01');
    assert.equal(found?.previewPath, `library_01/${id}`);
    assert.ok(found.entry.thumbnail.includes(`/assets/library_01/${id}/`));
    assert.equal(found.entry.sourceProof.github.previewPath, `library_01/${id}`);
    assert.equal(found.entries.length, 3);
  }
  assert.equal(snapshotReads.length, recoveredIds.length);
  const unknown = await resolveRecovered({ branch: 'main', basePath: 'library' }, 'not-a-recovered-work');
  assert.equal(unknown, null);
  assert.equal(snapshotReads.length, recoveredIds.length);
});

test('structured file manifests resolve skeleton sets without GitHub directory API calls', async () => {
  const start = source.indexOf('async function findSpineSetDirectories(');
  const end = source.indexOf('// Download buttons for the work page sidebar', start);
  const helper = source.slice(start, end).trim();
  let directoryReads = 0;
  const findDirectories = new Function(
    'cleanRepoPath', 'isSkeleton', 'isAtlas', 'isImage', 'joinRepoPath', 'githubList', 'indexedFilePath',
    helper + '; return findSpineSetDirectories;',
  )(
    value => String(value || '').split('/').filter(Boolean).join('/'),
    name => ['.json', '.skel', '.bytes'].some(ext => String(name || '').toLowerCase().endsWith(ext)),
    name => String(name || '').toLowerCase().endsWith('.atlas'),
    name => ['.png', '.webp', '.jpg', '.jpeg', '.dds'].some(ext => String(name || '').toLowerCase().endsWith(ext)),
    (...parts) => parts.filter(Boolean).join('/'),
    async () => { directoryReads += 1; throw new Error('Directory listing should not be needed'); },
    indexedFilePath,
  );
  const result = await findDirectories({}, 'library_02/legacy-work', 3, {
    files: [
      { path: 'library_02/legacy-work/rig/hero.json', name: 'hero.json' },
      { path: 'library_02/legacy-work/rig/hero.atlas', name: 'hero.atlas' },
      { path: 'library_02/legacy-work/rig/hero.png', name: 'hero.png' },
    ],
  });
  assert.equal(directoryReads, 0);
  assert.equal(result.length, 1);
  assert.ok(result[0].items.some(item => item.name === 'hero.json'));
  assert.ok(result[0].items.some(item => item.name === 'hero.atlas'));
  assert.ok(result[0].items.some(item => item.name === 'hero.png'));
});

test('legacy indexed skeleton/atlas/texture fields bypass a throttled directory listing', async () => {
  const start = source.indexOf('async function findSpineSetDirectories(');
  const end = source.indexOf('// Download buttons for the work page sidebar', start);
  assert.ok(start >= 0 && end > start, 'findSpineSetDirectories source must exist');
  const helper = source.slice(start, end).trim();
  let directoryReads = 0;
  const findDirectories = new Function(
    'cleanRepoPath', 'isSkeleton', 'isAtlas', 'isImage', 'joinRepoPath', 'githubList', 'indexedFilePath',
    helper + '; return findSpineSetDirectories;',
  )(
    value => String(value || '').split('/').filter(Boolean).join('/'),
    name => ['.json', '.skel', '.bytes'].some(ext => String(name || '').toLowerCase().endsWith(ext)),
    name => String(name || '').toLowerCase().endsWith('.atlas'),
    name => ['.png', '.webp', '.jpg', '.jpeg', '.dds'].some(ext => String(name || '').toLowerCase().endsWith(ext)),
    (...parts) => parts.filter(Boolean).join('/'),
    async () => { directoryReads += 1; throw new Error('GitHub Contents API temporarily unavailable'); },
    indexedFilePath,
  );
  const result = await findDirectories({}, 'library_02/legacy-work', 3, {
    uploadedAt: '2026-10-24T21:46:51.258Z',
    skeleton: '276-Spine(2014).json',
    atlas: '276-Spine(2014).atlas',
    textures: ['276-Spine(2014).png', 'preview.webp'],
  });
  assert.equal(directoryReads, 0, 'indexed legacy files must not depend on a live directory listing');
  assert.equal(result.length, 1);
  assert.ok(result[0].items.some(item => item.name === '276-Spine(2014).json'));
  assert.ok(result[0].items.some(item => item.name === '276-Spine(2014).atlas'));
  assert.ok(result[0].items.some(item => item.name === '276-Spine(2014).png'));
});


test('new work in a non-first collection is found by the first cache-busted index read', async () => {
  const freshEntry = { id: 'fresh-library-03-work', previewPath: 'library_03/fresh-library-03-work' };
  const reads = new Map();
  const resolveFresh = new Function(
    'cleanRepoPath', 'libraryCollectionPaths', 'githubText', 'previewIndexPath',
    'joinRepoPath', 'githubList', 'shouldRefreshPreviewIndexOnMiss',
    snippet + '; return resolveEntryRecord;',
  )(
    value => String(value || '').split('/').filter(Boolean).join('/'),
    async () => ['library_04', 'library_03'],
    async (_settings, path, options = {}) => {
      const count = (reads.get(path) || 0) + 1;
      reads.set(path, count);
      if (path === 'library_03/index.json') {
        if (options.cacheBust) return JSON.stringify([freshEntry]);
        return '[]'; // stale cached index from before this work was published
      }
      return '[]';
    },
    previewIndexPath,
    (...parts) => parts.filter(Boolean).join('/'),
    async () => [],
    shouldRefreshPreviewIndexOnMiss,
  );

  const found = await resolveFresh({ basePath: 'library' }, freshEntry.id);
  assert.equal(found?.entry.id, freshEntry.id);
  assert.equal(found?.basePath, 'library_03');
  assert.equal(reads.get('library_03/index.json'), 1,
    'the first cache-busted index read must already see the newly published work');
});


test('converted runtime metadata augments a non-empty original source manifest', async () => {
  const start = source.indexOf('async function findSpineSetDirectories(');
  const end = source.indexOf('// Download buttons for the work page sidebar', start);
  const helper = source.slice(start, end).trim();
  let directoryReads = 0;
  const findDirectories = new Function(
    'cleanRepoPath', 'isSkeleton', 'isAtlas', 'isImage', 'joinRepoPath', 'githubList', 'indexedFilePath',
    helper + '; return findSpineSetDirectories;',
  )(
    value => String(value || '').split('/').filter(Boolean).join('/'),
    name => ['.json', '.skel', '.bytes'].some(ext => String(name || '').toLowerCase().endsWith(ext)),
    name => String(name || '').toLowerCase().endsWith('.atlas'),
    name => ['.png', '.webp', '.jpg', '.jpeg', '.dds'].some(ext => String(name || '').toLowerCase().endsWith(ext)),
    (...parts) => parts.filter(Boolean).join('/'),
    async () => { directoryReads += 1; throw new Error('Converted runtime should be resolved from indexed metadata'); },
    indexedFilePath,
  );
  const result = await findDirectories({}, 'library_03/converted-work', 3, {
    uploadedAt: '2026-12-03T05:00:00.000Z',
    files: [
      'converted-work.spine',
      'images/source.png',
    ],
    skeleton: 'export/converted-work.json',
    atlas: 'export/converted-work.atlas',
    textures: ['export/converted-work.png'],
  });
  assert.equal(directoryReads, 0);
  assert.equal(result.length, 1);
  assert.equal(result[0].path, 'library_03/converted-work/export');
  assert.ok(result[0].items.some(item => item.name === 'converted-work.json'));
  assert.ok(result[0].items.some(item => item.name === 'converted-work.atlas'));
  assert.ok(result[0].items.some(item => item.name === 'converted-work.png'));
});


test('atlas page names resolve exact sibling textures when the cached file manifest is incomplete', () => {
  const start = source.indexOf('function atlasPageTexturePath(');
  const end = source.indexOf('function safePublicVideo(', start);
  assert.ok(start >= 0 && end > start, 'atlas page texture resolver must exist');
  const helper = source.slice(start, end).trim();
  const resolve = new Function('imageMatchesAtlasPage', 'joinRepoPath', helper + '; return atlasPageTexturePath;')(
    (imageName, pageName) => String(imageName || '').toLowerCase() === String(pageName || '').toLowerCase(),
    (...parts) => parts.filter(Boolean).join('/'),
  );
  const knownTextures = [
    { name: 'illust_dating22_2.png', path: 'library/work/illust_dating22_2.png' },
    { name: 'illust_dating22_2_2.png', path: 'library/work/illust_dating22_2_2.png' },
  ];
  assert.equal(
    resolve(knownTextures, 'illust_dating22_2_3.png', 'library/work'),
    'library/work/illust_dating22_2_3.png',
    'an atlas page omitted from a stale manifest must still resolve to its exact sibling asset',
  );
  assert.equal(
    resolve(knownTextures, 'illust_dating22_2_2.png', 'library/work'),
    'library/work/illust_dating22_2_2.png',
    'existing exact texture matches must remain unchanged',
  );
});
