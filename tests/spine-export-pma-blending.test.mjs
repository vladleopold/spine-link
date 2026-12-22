import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { atlasUsesPremultipliedAlpha } from '../lib/atlas-pma.js';

const renderer = readFileSync(new URL('../scripts/spine-export-webm.mjs', import.meta.url), 'utf8');

test('atlas PMA parser recognizes explicit true and false values', () => {
  assert.equal(atlasUsesPremultipliedAlpha('page.png\nsize: 256, 256\npma: true\n'), true);
  assert.equal(atlasUsesPremultipliedAlpha('page.png\nsize: 256, 256\npma: false\n'), false);
  assert.equal(atlasUsesPremultipliedAlpha('page.png\nsize: 256, 256\n'), false);
  assert.equal(atlasUsesPremultipliedAlpha('pma: maybe\n'), false);
});

test('the selected atlas PMA flag is read after source validation', () => {
  const guard = renderer.indexOf("if (!skeletonFile || !atlasFile || textureFiles.length === 0)");
  const atlasRead = renderer.indexOf("fs.readFileSync(atlasLocalPath, 'utf8')");
  assert.notEqual(guard, -1, 'source validation guard must exist');
  assert.notEqual(atlasRead, -1, 'atlas metadata read must exist');
  assert.ok(guard < atlasRead, 'source files must be validated before reading atlas metadata');
  assert.match(renderer, /import \{ atlasUsesPremultipliedAlpha \} from ['"]\.\/lib\/atlas-pma\.js['"]/);
  assert.match(renderer, /const premultipliedAlpha = atlasUsesPremultipliedAlpha\(atlasContent\)/);
});

test('animation discovery and final capture use the selected atlas PMA mode', () => {
  const warmup = renderer.slice(renderer.indexOf('async function warmUpAnimations'), renderer.indexOf('const requestedAnimation'));
  const capture = renderer.slice(renderer.indexOf('function buildCaptureHtml'), renderer.indexOf('const tempDir'));
  assert.match(warmup, /premultipliedAlpha:\$\{premultipliedAlpha\}/);
  assert.match(capture, /premultipliedAlpha:\s*\$\{premultipliedAlpha\}/);
  assert.doesNotMatch(renderer, /premultipliedAlpha:\s*false/);
});

test('PMA export preserves source texture data without heuristic pixel rewriting', () => {
  const capture = renderer.slice(renderer.indexOf('function buildCaptureHtml'), renderer.indexOf('const tempDir'));
  assert.match(capture, /textures:\s*\$\{JSON\.stringify\(textureRawUrls\)\}/);
  assert.doesNotMatch(capture, /getImageData\(|putImageData\(|toDataURL\(/);
  assert.doesNotMatch(capture, /preparePmaTextures|transparentizeAtlasEffectRegions/);
});
