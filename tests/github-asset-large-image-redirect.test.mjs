import test from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/github-asset.js';

function response() {
  return {
    headers: {}, code: 200, body: null,
    setHeader(key, value) { this.headers[key.toLowerCase()] = value; return this; },
    getHeader(key) { return this.headers[key.toLowerCase()]; },
    status(value) { this.code = value; return this; },
    send(value) { this.body = value; return this; },
    end(value) { this.body = value ?? this.body; return this; },
  };
}

test('3.3 MB Spine texture images redirect to the exact version-keyed public GitHub raw asset before Vercel buffers them', async () => {
  const originalFetch = globalThis.fetch;
  const assetPath = 'library_02/Spine-animation-2026-11-18T16-53-44-355Z/illust_dating22_2.png';
  const rawUrl = 'https://raw.githubusercontent.com/vladleopold/spine/main/' + assetPath;
  let fetchCalls = 0;
  globalThis.fetch = async (input) => {
    fetchCalls += 1;
    assert.match(String(input), /api\.github\.com\/repos\/vladleopold\/spine\/contents\/library_03\/Spine-animation-2026-12-01T23-57-12-307Z\/youbeier_1\.png\?ref=main/);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        size: 3_460_649,
        sha: 'large-texture-blob-sha',
        download_url: rawUrl,
        content: '',
        encoding: 'none',
      }),
    };
  };

  try {
    const res = response();
    await handler({
      method: 'GET',
      headers: {},
      query: { path: assetPath, v: 'large-texture-regression-v1' },
    }, res);

    assert.equal(res.code, 302, 'large texture must bypass the Vercel function response body');
    assert.equal(res.headers.location, rawUrl + '?v=large-texture-regression-v1', 'redirect must target the exact matching, cache-versioned GitHub raw asset');
    assert.equal(res.headers['x-spine-link-asset-delivery'], 'raw-github-redirect');
    assert.equal(res.headers['content-type'], 'image/png');
    assert.equal(res.body, null, 'the function must not buffer or return the large image bytes');
    assert.equal(fetchCalls, 1, 'the large image must not be fetched into the function memory');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('small Spine texture images continue to use the same-origin asset proxy', async () => {
  const originalFetch = globalThis.fetch;
  const assetPath = 'library_03/small/small.png';
  const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0]);
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      size: bytes.length,
      sha: 'small-texture-blob-sha',
      content: bytes.toString('base64'),
      encoding: 'base64',
    }),
  });

  try {
    const res = response();
    await handler({
      method: 'GET',
      headers: {},
      query: { path: assetPath, v: 'small-texture-regression-v1' },
    }, res);

    assert.equal(res.code, 200);
    assert.equal(res.headers['content-type'], 'image/png');
    assert.deepEqual(res.body, bytes);
    assert.equal(res.headers['x-spine-link-asset-delivery'], undefined);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
