import assert from 'node:assert/strict';
import test from 'node:test';
import { appendAssetVersion, assetVersionForEntry } from '../lib/asset-version.js';

test('entry asset URLs use a new cache epoch to invalidate stale CDN and service-worker responses', () => {
  const version = assetVersionForEntry({
    id: 'Spine-animation-2026-11-18T16-53-44-355Z',
    uploadedAt: '2026-11-18T16:53:44.355Z',
    webmGeneratedAt: '2026-11-18T16:53:44.355Z',
    posterGeneratedAt: '2026-11-18T16:53:44.355Z',
  });

  assert.match(version, /^spine-assets-v2-/);
  assert.ok(version.length <= 120);

  assert.equal(
    appendAssetVersion(
      'https://spine-link.vercel.app/assets/library_02/Spine-animation/texture.png',
      version,
    ),
    'https://spine-link.vercel.app/assets/library_02/Spine-animation/texture.png?v=' + encodeURIComponent(version),
  );
});

test('asset URLs preserve existing version parameters and unrelated query parameters', () => {
  const version = assetVersionForEntry({ uploadedAt: '2026-12-13T03:00:00.000Z' });

  assert.equal(
    appendAssetVersion('https://spine-link.vercel.app/assets/a.png?quality=full', version),
    'https://spine-link.vercel.app/assets/a.png?quality=full&v=' + encodeURIComponent(version),
  );
  assert.equal(
    appendAssetVersion('https://spine-link.vercel.app/assets/a.png?v=already-versioned', version),
    'https://spine-link.vercel.app/assets/a.png?v=already-versioned',
  );
});
