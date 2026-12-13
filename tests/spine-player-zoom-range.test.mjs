import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../src/SpineApp.tsx', import.meta.url), 'utf8');
const preview = readFileSync(new URL('../api/github-preview.js', import.meta.url), 'utf8');

test('Spine player supports smart zoom from 10% through 1000%', () => {
  assert.ok(app.includes('min="0.1"'), 'editor minimum must be 10%');
  assert.ok(app.includes('max="10"'), 'editor maximum must be 1000%');
  assert.ok(app.includes('Math.min(10, Math.max(0.1, nextZoom))'), 'editor zoom must clamp to 10%–1000%');
  assert.ok(app.includes('zoomFocusRef.current = focus ?? { x: 0.5, y: 0.5 }'), 'zoom must retain the pointer focus');
  assert.ok(preview.includes('Math.min(10, Math.max(0.1, Number(nextZoom)))'), 'public preview must accept 10%–1000%');
  assert.ok(!preview.includes('Math.max(0.6, Number(nextZoom))'), 'runtime must not retain the old 60% minimum');
});
