import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../src/SpineApp.tsx', import.meta.url), 'utf8');
const preview = readFileSync(new URL('../api/github-preview.js', import.meta.url), 'utf8');

test('public Spine runtime accepts the full zoom-out range exposed by the editor', () => {
  assert.ok(app.includes('min="0.25"'), 'editor minimum must be 25%');
  assert.ok(app.includes('max="4"'), 'editor maximum must be 400%');
  assert.ok(preview.includes('Math.min(4, Math.max(0.25, Number(nextZoom)))'), 'runtime must accept the full 25%–400% range');
  assert.ok(!preview.includes('Math.max(0.6, Number(nextZoom))'), 'runtime must not retain the old 60% minimum');
});
