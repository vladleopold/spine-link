import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../src/SpineApp.tsx', import.meta.url), 'utf8');
const preview = readFileSync(new URL('../api/github-preview.js', import.meta.url), 'utf8');

test('editor and public Spine runtime both support 25%–1000% zoom', () => {
  assert.ok(app.includes('min="0.25"'), 'editor minimum must be 25%');
  assert.ok(app.includes('max="10"'), 'editor maximum must be 1000%');
  assert.ok(preview.includes('Math.min(10, Math.max(0.25, Number(nextZoom)))'), 'runtime must accept the full 25%–1000% range');
  assert.ok(!preview.includes('Math.min(4, Math.max(0.25, Number(nextZoom)))'), 'runtime must not retain the old 400% maximum');
});

test('wheel zoom scales proportionally and pinch zoom follows the gesture ratio', () => {
  assert.match(app, /zoomFactor\s*=\s*Math\.exp\(/, 'wheel zoom must use proportional steps at every magnification');
  assert.ok(app.includes('changeZoom(zoomRef.current * (nextDistance / previousDistance))'), 'pinch zoom must follow the two-finger distance ratio');
});
