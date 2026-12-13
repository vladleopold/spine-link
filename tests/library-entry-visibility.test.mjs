import test from 'node:test';
import assert from 'node:assert/strict';
import { isPublicLibraryCardEligible } from '../lib/library-entry-visibility.js';

test('public library hides entries with explicitly blocked preview/export status', () => {
  assert.equal(isPublicLibraryCardEligible({
    id: 'bass_machine-2026-12-12T03-07-56-219Z',
    previewStatus: 'blocked',
    webmStatus: 'blocked-missing-source',
  }), false);
  assert.equal(isPublicLibraryCardEligible({
    id: 'failed-spine-import',
    sourceKind: 'spine-project',
    conversionStatus: 'failed',
  }), false);
});

test('public library retains ready Spine projects and legacy entries without failure status', () => {
  assert.equal(isPublicLibraryCardEligible({
    sourceKind: 'spine-project',
    previewStatus: 'ready',
    webmStatus: 'ready',
    conversionStatus: 'ready',
  }), true);
  assert.equal(isPublicLibraryCardEligible({ id: 'legacy-entry', files: ['image.png'] }), true);
});

test('archive mode preserves incomplete entries for history and recovery', () => {
  assert.equal(isPublicLibraryCardEligible({
    previewStatus: 'blocked',
    webmStatus: 'blocked-missing-source',
  }, { archive: true }), true);
});
