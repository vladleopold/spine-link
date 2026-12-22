import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const libraryApi = readFileSync(new URL('../api/github-library.js', import.meta.url), 'utf8');

test('public portfolio filters incomplete imports while archive mode keeps them recoverable', () => {
  const route = libraryApi.match(
    /const entries = isArchivePage[\\s\\S]{0,700}?\\n    \/\/ Never show somebody else's works/,
  );

  assert.ok(route, 'library route selection block must exist');
  assert.match(route[0], /isArchivePage\\s*\\?\\s*allEntries/);
  assert.match(route[0], /isPublicLibraryCardEligible\\(entry\\)/);
});
