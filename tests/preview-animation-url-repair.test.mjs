import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../api/github-preview.js', import.meta.url), 'utf8');
const start = source.indexOf('function repairAnimationAssetUrl(');
const end = source.indexOf('// The per-animation folder', start);
assert.ok(start >= 0 && end > start, 'repairAnimationAssetUrl source must exist');
const repairAnimationAssetUrl = new Function(
  'cleanRepoPath', 'basename', 'dirnameOfAnimationUrl', 'joinRepoPath', 'assetUrlForRepoPath',
  `${source.slice(start, end)}; return repairAnimationAssetUrl;`,
)(
  value => String(value || '').split('/').filter(Boolean).join('/'),
  value => String(value || '').split('/').filter(Boolean).pop() || '',
  url => { const parts = String(url).split('?')[0].split('#')[0].split('/').filter(Boolean); parts.pop(); return parts.pop() || ''; },
  (...parts) => parts.filter(Boolean).join('/'),
  (origin, path, version) => `${origin}/assets/${path}${version ? `?v=${version}` : ''}`,
);

const entry = { previewPath: 'library_03/bass_machine' };
const origin = 'https://spine-link.vercel.app';

test('preserves absolute external animation asset URLs', () => {
  const url = 'https://github.com/vladleopold/spine/releases/download/r1/Idle.mov';
  assert.equal(repairAnimationAssetUrl(entry, url, origin), url);
});

test('repairs same-origin animation URLs after collection rotation', () => {
  assert.equal(
    repairAnimationAssetUrl(entry, `${origin}/assets/library/old/animations/Idle/Idle.webm?v=abc`, origin),
    `${origin}/assets/library_03/bass_machine/animations/Idle/Idle.webm?v=abc`,
  );
});

test('repairs relative animation URLs after collection rotation', () => {
  assert.equal(
    repairAnimationAssetUrl(entry, '/assets/library/old/animations/Idle/Idle.webm', origin),
    `${origin}/assets/library_03/bass_machine/animations/Idle/Idle.webm`,
  );
});
