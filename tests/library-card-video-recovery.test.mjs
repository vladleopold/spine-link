import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const library = fs.readFileSync(new URL('../api/github-library.js', import.meta.url), 'utf8');

test('library cards retry the next WebM source when the primary preview URL fails', () => {
  assert.match(library, /data-video-fallbacks=/);
  assert.match(library, /video\.addEventListener\(["']error["']/);
  assert.match(library, /dataset\.videoFallbacks/);
  assert.match(library, /fallbackSources\.shift\(\)/);
  assert.match(library, /video\.load\(\)/);
});

test('library card fallback candidates include medium, standard, low and repository-file WebM variants', () => {
  const start = library.indexOf('const webmPreviewCandidates');
  assert.notEqual(start, -1, 'card source candidates must be assembled explicitly');
  const candidates = library.slice(start, library.indexOf(';', start) + 1);
  assert.match(candidates, /webmPreviewMedium/);
  assert.match(candidates, /webmPreview/);
  assert.match(candidates, /webmPreviewLow/);
  assert.match(candidates, /derivedMediaFromFiles/);
});
