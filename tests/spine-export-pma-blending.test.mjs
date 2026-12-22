import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const renderer = readFileSync(new URL('../scripts/spine-export-webm.mjs', import.meta.url), 'utf8');

test('WebM renderer derives PMA from the same atlas metadata as the interactive player', () => {
  assert.match(renderer, /function atlasUsesPremultipliedAlpha\(text\)/);
  assert.match(renderer, /const premultipliedAlpha = atlasUsesPremultipliedAlpha\(atlasContent\)/);
  assert.match(renderer, /premultipliedAlpha:\$\{premultipliedAlpha\}/);
  assert.doesNotMatch(renderer, /premultipliedAlpha:\s*false/);
  assert.match(renderer, /async function preparePmaTextures\(\)/);
  assert.match(renderer, /transparentizeAtlasEffectRegions|pageRegions\(pageName\)/);
  assert.match(renderer, /config\.textures = preparedTextures/);
});

test('WebM warmup and final capture both use the atlas PMA mode', () => {
  const warmup = renderer.slice(renderer.indexOf('async function warmUpAnimations'), renderer.indexOf('const requestedAnimation'));
  const capture = renderer.slice(renderer.indexOf('function buildCaptureHtml'), renderer.indexOf('const tempDir'));
  assert.match(warmup, /premultipliedAlpha:\$\{premultipliedAlpha\}/);
  assert.match(capture, /premultipliedAlpha:\s*\$\{premultipliedAlpha\}/);
});

test('PMA export preserves source texture pixels instead of threshold-erasing atlas regions', () => {
  assert.doesNotMatch(renderer, /async function preparePmaTextures\(\)/);
  assert.doesNotMatch(renderer, /data\[i\]=data\[i\+1\]=data\[i\+2\]=data\[i\+3\]=0/);
  assert.match(renderer, /textures:\s*\$\{JSON\.stringify\(textureRawUrls\)\}/);
});
