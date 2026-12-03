import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../src/SpineApp.tsx', import.meta.url), 'utf8');
const preview = readFileSync(new URL('../api/github-preview.js', import.meta.url), 'utf8');

test('public Spine runtime accepts the full zoom-out range exposed by the editor', () => {
  assert.match(app, /min="0\\.25"/);
  assert.match(app, /max="4"/);
  assert.match(preview, /Math\\.min\\(4, Math\\.max\\(0\\.25, Number\\(nextZoom\\)\\)\\)/);
  assert.doesNotMatch(preview, /Math\\.max\\(0\\.6, Number\\(nextZoom\\)\\)/);
});
