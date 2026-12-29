import fs from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { cacheProfiles } from '../lib/cache-headers.js';

const assetHandler = fs.readFileSync(new URL('../api/github-asset.js', import.meta.url), 'utf8');

test('mutable video assets revalidate quickly instead of remaining stale for a week', () => {
  assert.equal(cacheProfiles.videoBrowser, 'public, max-age=0, must-revalidate');
  assert.equal(cacheProfiles.videoCdn, 'public, s-maxage=30, stale-while-revalidate=30');
  assert.match(assetHandler, /if \(isVideoPath\(path\)\) return \[cacheProfiles\.videoBrowser, cacheProfiles\.videoCdn\]/);
  assert.equal((assetHandler.match(/isVideoPath\(assetPath\) \? 30_000 : memoryCacheTtlMs/g) || []).length, 2);
});
