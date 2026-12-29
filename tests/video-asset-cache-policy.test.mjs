import test from 'node:test';
import assert from 'node:assert/strict';
import { cacheProfiles } from '../lib/cache-headers.js';

test('mutable video assets revalidate quickly instead of remaining stale for a week', () => {
  assert.equal(cacheProfiles.videoBrowser, 'public, max-age=0, must-revalidate');
  assert.equal(cacheProfiles.videoCdn, 'public, s-maxage=30, stale-while-revalidate=30');
});
