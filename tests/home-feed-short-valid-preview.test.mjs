import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const previewSource = fs.readFileSync(new URL('../api/github-preview.js', import.meta.url), 'utf8');
const targetStart = previewSource.indexOf('function resolvePreviewTarget(');
const targetEnd = previewSource.indexOf('// Compact download picker', targetStart);
assert.ok(targetStart >= 0 && targetEnd > targetStart, 'resolvePreviewTarget must exist');
const resolvePreviewTarget = new Function(
  previewSource.slice(targetStart, targetEnd) + '; return resolvePreviewTarget;',
)();

test('a valid 1.86-second WebM is not hidden when legacy index metadata omits frame count', () => {
  const url = 'https://spine-link.vercel.app/assets/library_02/work/preview.webm';
  const result = resolvePreviewTarget({
    id: 'short-valid-work',
    previewAnimation: 'idle',
    defaultAnimation: 'idle',
    previewDuration: 1.8666667,
    webmPreview: url,
    webmPreviewMedium: url,
    webpPoster: 'https://spine-link.vercel.app/assets/library_02/work/preview.webp',
  });
  assert.equal(result.url, url);
  assert.equal(result.lowUrl, url);
});

test('known one-to-five-frame clips remain excluded even when their duration exceeds half a second', () => {
  const url = 'https://spine-link.vercel.app/assets/library_02/work/preview.webm';
  for (const previewFrameCount of [1, 2, 5]) {
    const result = resolvePreviewTarget({
      previewAnimation: 'idle',
      defaultAnimation: 'idle',
      previewDuration: 1.2,
      previewFrameCount,
      webmPreview: url,
      webmPreviewMedium: url,
      webpPoster: 'https://spine-link.vercel.app/assets/library_02/work/preview.webp',
    });
    assert.equal(result.url, '');
  }
});

test('clips shorter than the archive minimum remain excluded even with many frames', () => {
  const result = resolvePreviewTarget({
    previewAnimation: 'idle',
    defaultAnimation: 'idle',
    previewDuration: 0.4,
    previewFrameCount: 30,
    webmPreview: 'https://spine-link.vercel.app/assets/library_02/work/preview.webm',
    webmPreviewMedium: 'https://spine-link.vercel.app/assets/library_02/work/preview.webm',
    webpPoster: 'https://spine-link.vercel.app/assets/library_02/work/preview.webp',
  });
  assert.equal(result.url, '');
});

test('home feed client accepts the same minimum duration and frame-count contract as the API', () => {
  const app = fs.readFileSync(new URL('../src/SpineApp.tsx', import.meta.url), 'utf8');
  const typeStart = app.indexOf('type HomeFeedEntry = {');
  const typeEnd = app.indexOf('};', typeStart);
  const feedType = app.slice(typeStart, typeEnd);
  assert.match(feedType, /previewFrameCount\?: number/);

  const filterStart = app.indexOf('const applyHomeFeedEntries =');
  const filterEnd = app.indexOf('setHomeFeedEntries(nextEntries)', filterStart);
  const filter = app.slice(filterStart, filterEnd);
  assert.match(filter, /previewDuration[^\n]*>=\s*0\.5/);
  assert.match(filter, /previewFrameCount/);
  assert.doesNotMatch(filter, /previewDuration[^\n]*>=\s*2/);
});

test('home feed API returns frame-count evidence to the client-side acceptance filter', () => {
  const archive = fs.readFileSync(new URL('../api/github-archive.js', import.meta.url), 'utf8');
  const start = archive.indexOf('function homepageFeedEntries(');
  const end = archive.indexOf('function mergeArchiveEntries(', start);
  const feed = archive.slice(start, end);
  assert.match(feed, /previewFrameCount:\s*Number\(entry\?\.previewFrameCount\s*\|\|\s*entry\?\.videoFrameCount\s*\|\|\s*0\)/);
});
