import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { atlasUsesPremultipliedAlpha } from '../lib/atlas-pma.js';
import { extractAtlasEffectRegions } from '../lib/atlas-effect-regions.js';
import { transparentizeAtlasEffectPixels } from '../lib/atlas-effect-pixels.js';

const renderer = readFileSync(new URL('../scripts/spine-export-webm.mjs', import.meta.url), 'utf8');

test('atlas PMA parser matches SpineApp across single-page and multi-page atlases', () => {
  assert.equal(atlasUsesPremultipliedAlpha('page.png\nsize: 256, 256\npma: true\n'), true);
  assert.equal(atlasUsesPremultipliedAlpha('page.png\nsize: 256, 256\npma: false\n'), false);
  assert.equal(atlasUsesPremultipliedAlpha('page.png\nsize: 256, 256\n'), false);
  assert.equal(atlasUsesPremultipliedAlpha('pma: maybe\n'), false);
  assert.equal(atlasUsesPremultipliedAlpha(
    'page-a.png\npma: false\n\npage-b.png\npma: true\n',
  ), true);
});

test('atlas effect-region extraction matches the requested texture page only', () => {
  const atlas = `effects-1.png
size: 128, 64
format: RGBA8888
filter: Linear,Linear
repeat: none

glow_small
  bounds: 1, 2, 3, 4

normal_body
  bounds: 5, 6, 7, 8

swirl
  bounds: 9, 10, 11, 12

light_g
  bounds: 13, 14, 15, 16

effects-2.png
size: 128, 64
format: RGBA8888
filter: Linear,Linear
repeat: none

spark_glow
  bounds: 21, 22, 23, 24
`;
  assert.deepEqual(extractAtlasEffectRegions(atlas, 'effects-1.png'), [
    { name: 'glow_small', x: 1, y: 2, width: 3, height: 4 },
    { name: 'swirl', x: 9, y: 10, width: 11, height: 12 },
    { name: 'light_g', x: 13, y: 14, width: 15, height: 16 },
  ]);
  assert.deepEqual(extractAtlasEffectRegions(atlas, 'effects-2.png'), [
    { name: 'spark_glow', x: 21, y: 22, width: 23, height: 24 },
  ]);
});

test('PMA effect cleanup clears only dark pixels inside the named atlas region', () => {
  const pixels = Uint8ClampedArray.from([
    20, 20, 20, 255,
    48, 0, 0, 200,
    49, 0, 0, 255,
    10, 10, 10, 255,
  ]);
  const changed = transparentizeAtlasEffectPixels(pixels, 4, 1, [
    { name: 'glow', x: 0, y: 0, width: 3, height: 1 },
  ]);

  assert.equal(changed, 2);
  assert.deepEqual([...pixels], [
    0, 0, 0, 0,
    0, 0, 0, 0,
    49, 0, 0, 255,
    10, 10, 10, 255,
  ]);
});

test('PMA effect cleanup rejects pixel buffers whose dimensions do not match', () => {
  assert.throws(
    () => transparentizeAtlasEffectPixels(new Uint8ClampedArray(3), 1, 1, []),
    /dimensions do not match/,
  );
});

test('the WebM renderer derives PMA and effect regions from the source atlas', () => {
  assert.match(renderer, /function atlasUsesPremultipliedAlpha|atlasUsesPremultipliedAlpha/);
  assert.match(renderer, /extractAtlasEffectRegions\(atlasContent/);
  assert.match(renderer, /const premultipliedAlpha = atlasUsesPremultipliedAlpha\(atlasContent\)/);
});

test('animation discovery and final capture use the selected atlas PMA mode', () => {
  const warmup = renderer.slice(renderer.indexOf('async function warmUpAnimations'), renderer.indexOf('const requestedAnimation'));
  const capture = renderer.slice(renderer.indexOf('function buildCaptureHtml'), renderer.indexOf('const tempDir'));
  assert.match(warmup, /premultipliedAlpha:\$\{premultipliedAlpha\}/);
  assert.match(capture, /premultipliedAlpha:\s*\$\{premultipliedAlpha\}/);
  assert.doesNotMatch(renderer, /premultipliedAlpha:\s*false/);
});

test('PMA capture mirrors SpineApp effect-region alpha preparation before constructing the player', () => {
  const capture = renderer.slice(renderer.indexOf('function buildCaptureHtml'), renderer.indexOf('const tempDir'));
  assert.match(capture, /preparePmaTextures/);
  assert.match(capture, /transparentizeAtlasEffectPixels/);
  assert.match(capture, /transparentizeAtlasEffectPixels\.toString\(\)/);
  assert.match(capture, /config\.textures\s*=\s*preparedTextures/);
  assert.match(capture, /new spine\.SpinePlayer\('player', config\)/);
});

test('straight-alpha textures bypass PMA effect-region rewriting', () => {
  const capture = renderer.slice(renderer.indexOf('function buildCaptureHtml'), renderer.indexOf('const tempDir'));
  assert.match(capture, /if\s*\(!pmaEnabled\)\s*return textureInputs/);
});
