import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isPublicLibraryCardEligible } from '../lib/library-entry-visibility.js';

const libraryApi = readFileSync(new URL('../api/github-library.js', import.meta.url), 'utf8');

test('public library hides explicitly blocked previews and exports', () => {
  assert.equal(isPublicLibraryCardEligible({
    id: 'blocked-preview',
    previewStatus: 'blocked',
    webmStatus: 'blocked-missing-source',
  }), false);
  assert.equal(isPublicLibraryCardEligible({
    id: 'blocked-webm',
    webmStatus: 'blocked-render-failed',
  }), false);
});

test('public library hides failed Spine project conversions', () => {
  assert.equal(isPublicLibraryCardEligible({
    id: 'failed-conversion',
    sourceKind: 'spine-project',
    conversionStatus: 'failed',
  }), false);
});

test('ready and legacy entries remain visible', () => {
  assert.equal(isPublicLibraryCardEligible({
    sourceKind: 'spine-project',
    previewStatus: 'ready',
    webmStatus: 'ready',
    conversionStatus: 'ready',
  }), true);
  assert.equal(isPublicLibraryCardEligible({ id: 'legacy-entry', files: ['image.png'] }), true);
});

test('archive mode preserves incomplete entries for recovery', () => {
  assert.equal(isPublicLibraryCardEligible({
    previewStatus: 'blocked',
    webmStatus: 'blocked-missing-source',
  }, { archive: true }), true);
});

test('public portfolio filters incomplete imports while archive mode keeps them recoverable', () => {
  const route = libraryApi.match(
    /const entries = isArchivePage[\s\S]{0,700}?\n    \/\/ Never show somebody else's works/,
  );

  assert.ok(route, 'library route selection block must exist');
  assert.match(route[0], /isArchivePage\s*\?\s*allEntries/);
  assert.match(route[0], /isPublicLibraryCardEligible\(entry\)/);
});
