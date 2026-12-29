import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const exporter = fs.readFileSync(new URL('../scripts/spine-export-webm.mjs', import.meta.url), 'utf8');

test('Spine WebM capture records the canvas at 60 frames per second', () => {
  assert.match(exporter, /captureStream\(60\)/,
    'MediaRecorder must sample the live Spine canvas at 60 FPS');
});

function sharedVp9Encoder() {
  const start = exporter.indexOf('const vp9 = (dim, bitrate, out) =>');
  assert.notEqual(start, -1, 'the shared VP9 encoder command must exist');
  const end = exporter.indexOf(';', start);
  assert.notEqual(end, -1, 'the shared VP9 encoder command must terminate');
  return exporter.slice(start, end + 1);
}

test('all encoded WebM quality tiers preserve a 60 FPS constant frame rate', () => {
  const vp9 = sharedVp9Encoder();
  assert.match(vp9, /fps=60/);
  assert.match(vp9, /-fps_mode cfr/);
  assert.match(vp9, /-g 60/);
});

test('binary animation warmup owns and closes its browser before capture starts', () => {
  const start = exporter.indexOf('async function warmUpAnimations()');
  const end = exporter.indexOf('const requestedAnimation', start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const warmup = exporter.slice(start, end);
  assert.match(warmup, /await chromium\.launch\(/);
  assert.match(warmup, /finally[\s\S]*?warmupBrowser\.close\(/);
  assert.match(warmup, /warmupBrowser\.newPage\(/);
});

test('animation duration lookup safely handles runtimes without a current track', () => {
  assert.ok(exporter.includes('var track = player.animationState ? player.animationState.getCurrent(0) : null;'));
  assert.ok(exporter.includes('} catch (e) {}'));
});

test('Spine 4.1 uses the legacy jsonUrl and atlasUrl player config', () => {
  assert.match(exporter, /const skeletonKey = .*usesLegacyConfig \? 'jsonUrl' : 'skeleton'/);
  assert.match(exporter, /const atlasKey = usesLegacyConfig \? 'atlasUrl' : 'atlas'/);
  assert.match(exporter, /usesLegacyConfig \? \(skeletonKey === 'skelUrl'/);
  assert.match(exporter, /usesLegacyConfig \? `atlasUrl: '\$\{atlasRawUrl\}'` : `atlas: '\$\{atlasRawUrl\}'`/);
});