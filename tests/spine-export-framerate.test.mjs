import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const exporter = fs.readFileSync(new URL('../scripts/spine-export-webm.mjs', import.meta.url), 'utf8');

test('Spine WebM capture records the canvas at 60 frames per second', () => {
  assert.match(exporter, /captureStream\\(60\\)/,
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
  assert.match(vp9, /fps=60/,
    'high, medium, and low tiers must normalize to 60 FPS');
  assert.match(vp9, /-fps_mode cfr/,
    'all quality tiers must use constant-frame-rate output');
  assert.match(vp9, /-g 60/,
    'keyframe interval must remain one second at 60 FPS');
});

test('all WebM encodes explicitly generate constant 60 FPS frames', () => {
  const vp9 = sharedVp9Encoder();
  assert.match(vp9, /-vf "fps=60"/,
    'the encoder must normalize irregular capture timestamps to 60 FPS');
  assert.match(vp9, /-fps_mode cfr/,
    'the output must use constant-frame-rate mode');
});

test('binary animation warmup owns and closes its browser before capture starts', () => {
  const warmup = exporter.slice(exporter.indexOf('async function warmUpAnimations()'), exporter.indexOf('const requestedAnimation'));
  assert.match(warmup, /await chromium\\.launch\\(/);
  assert.match(warmup, /finally[\\s\\S]*?warmupBrowser\\.close\\(/);
  assert.doesNotMatch(warmup, /browser\\.newPage\\(/);
});

test('animation duration lookup safely handles runtimes without a current track', () => {
  assert.match(exporter, /try \\{\\s*var track = player\\.animationState \\? player\\.animationState\\.getCurrent\\(0\\) : null;/);
  assert.match(exporter, /catch \\(e\\) \\{\\}/);
});

test('Spine 4.1 uses the legacy jsonUrl and atlasUrl player config', () => {
  assert.match(exporter, /const usesLegacyConfig = isLegacy \\|\\| \\/\\^4\\\\\\.1\\\\\\.\\//,
    'Spine 4.1 must be detected with a valid version regex');
});
