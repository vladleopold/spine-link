import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const archive = fs.readFileSync(new URL('../api/github-archive.js', import.meta.url), 'utf8');

function section(start, end) {
  const from = archive.indexOf(start);
  const to = archive.indexOf(end, from + start.length);
  assert.notEqual(from, -1, 'missing section start: ' + start);
  assert.notEqual(to, -1, 'missing section end: ' + end);
  return archive.slice(from, to);
}

test('a failed WebP poster never deletes an otherwise-ready WebM source', () => {
  const card = section('function lightweightCardHtml(', 'function imageSizeFromBuffer(');
  assert.doesNotMatch(card, /delete c\.dataset\.videoSrc/);
  const attach = section('function attach(card)', 'feed.querySelectorAll');
  assert.doesNotMatch(attach, /delete card\.dataset\.videoSrc/);
  const pagination = section('function makeCard(item,index)', '// Hold preloaded images');
  assert.doesNotMatch(pagination, /delete card\.dataset\.videoSrc/);
});

test('archive autoplay can play a verified WebM when its WebP poster failed', () => {
  const playback = section('function startVideo(card)', 'function updateAutoplay()');
  assert.match(playback, /ready-video-no-poster/);
  assert.match(playback, /posterReady=Boolean\(poster&&poster\.complete&&poster\.naturalWidth>0&&isGeneratedPosterUrl/);
  assert.match(playback, /if\(!posterReady&&!posterFailed\)return;/);
  assert.match(playback, /card\.dataset\.videoSrc/);
  const attach = section('function attach(card)', 'feed.querySelectorAll');
  assert.match(attach, /ready-video-no-poster/);
  const pagination = section('function makeCard(item,index)', '// Hold preloaded images');
  assert.match(pagination, /ready-video-no-poster/);
});

test('archive accepts canonical and per-animation generated WebP poster names', () => {
  const validator = section('function isGeneratedPosterUrl(url)', 'function startVideo(card)');
  // The validator lives inside an HTML template literal. Decode the template
  // escapes before executing the exact client-side predicate.
  const emittedValidator = validator.replace(/\\\\/g, '\\');
  const isGeneratedPosterUrl = new Function(emittedValidator + '; return isGeneratedPosterUrl;')();
  assert.ok(validator.includes("anim-animation-\\\\d+-preview-"), 'validator must accept per-animation generated poster filenames');
  assert.equal(isGeneratedPosterUrl('https://spine-link.vercel.app/assets/library_02/work/preview-low.webp'), true);
  assert.equal(isGeneratedPosterUrl('https://spine-link.vercel.app/assets/library_02/work/animations/animation-0/work-anim-animation-0-preview-low.webp'), true);
  assert.equal(isGeneratedPosterUrl('https://spine-link.vercel.app/assets/library_02/work/animations/animation-1/work-anim-animation-1-preview-medium.webp'), true);
  assert.equal(isGeneratedPosterUrl('https://spine-link.vercel.app/assets/library_02/work/texture.webp'), false);
});
