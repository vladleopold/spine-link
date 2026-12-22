import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const renderer = readFileSync(new URL('../scripts/spine-export-webm.mjs', import.meta.url), 'utf8');

test('WebM renderer reads the PMA flag from the selected atlas', () => {
  assert.match(renderer, /function atlasUsesPremultipliedAlpha\(text\)/);
  assert.match(renderer, /const premultipliedAlpha = atlasUsesPremultipliedAlpha\(atlasContent\)/);
});

test('animation discovery and final WebM capture use the atlas PMA setting', () => {
  const warmup = renderer.slice(renderer.indexOf('async function warmUpAnimations'), renderer.indexOf('const requestedAnimation'));
  const capture = renderer.slice(renderer.indexOf('function buildCaptureHtml'), renderer.indexOf('const tempDir'));
  assert.match(warmup, /premultipliedAlpha:\$\{premultipliedAlpha\}/);
  assert.match(capture, /premultipliedAlpha:\s*\$\{premultipliedAlpha\}/);
  assert.doesNotMatch(renderer, /premultipliedAlpha:\s*false/);
});

test('PMA rendering passes original texture URLs without destructive pixel rewriting', () => {
  const capture = renderer.slice(renderer.indexOf('function buildCaptureHtml'), renderer.indexOf('const tempDir'));
  assert.match(capture, /textures:\s*\$\{JSON\.stringify\(textureRawUrls\)\}/);
  assert.doesNotMatch(capture, /getImageData\(|putImageData\(|toDataURL\(/);
  assert.doesNotMatch(capture, /preparePmaTextures|transparentizeAtlasEffectRegions/);
});
