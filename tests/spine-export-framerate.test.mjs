import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const exporter = fs.readFileSync(new URL('../scripts/spine-export-webm.mjs', import.meta.url), 'utf8');

test('Spine WebM capture records the canvas at 60 frames per second', () => {
  assert.match(exporter, /captureStream\(60\)/,
    'MediaRecorder must sample the live Spine canvas at 60 FPS');
});

test('all encoded WebM quality tiers preserve a 60 FPS constant frame rate', () => {
  const vp9 = exporter.match(/const vp9 = \(dim, bitrate, out\) =>([\s\S]*?);/);
  assert.ok(vp9, 'the shared VP9 encoder command must exist');
  assert.match(vp9[1], /-r 60/,
    'high, medium, and low tiers must all encode at 60 FPS');
  assert.match(vp9[1], /-g 60/,
    'keyframe interval must remain one second at 60 FPS');
});

test('all WebM encodes explicitly generate constant 60 FPS frames', () => {
  const vp9 = exporter.match(/const vp9 = \\(dim, bitrate, out\\) =>([\\s\\S]*?);/);
  assert.ok(vp9, 'the shared VP9 encoder command must exist');
  assert.match(vp9[1], /fps=60/, 'the encoder must normalize irregular capture timestamps to 60 FPS');
  assert.match(vp9[1], /-fps_mode cfr/, 'the output must use constant-frame-rate mode');
});
