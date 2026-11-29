import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import handler from '../api/github-asset.js';

const source = JSON.parse(readFileSync(new URL('./fixtures/anniu-2.1.27.json', import.meta.url), 'utf8'));
const path = 'library_02/anniu-2026-10-24T02-06-22-726Z/anniu.json.spine38';

function response() {
  return {
    headers: {}, code: 200, body: null,
    setHeader(key, value) { this.headers[key.toLowerCase()] = value; return this; },
    status(value) { this.code = value; return this; },
    send(value) { this.body = value; return this; },
    end(value) { this.body = value ?? this.body; return this; },
  };
}

async function requestConvertedAsset(skeleton, version) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    assert.match(String(input), /contents\/library_02\/anniu-2026-10-24T02-06-22-726Z\/anniu\.json\?ref=main/);
    const bytes = Buffer.from(JSON.stringify(skeleton), 'utf8');
    return {
      ok: true,
      status: 200,
      json: async () => ({
        content: bytes.toString('base64'),
        encoding: 'base64',
        size: bytes.length,
        sha: 'anniu-fixture-' + version,
      }),
    };
  };
  try {
    const res = response();
    await handler({
      method: 'GET',
      headers: {},
      query: { path, spineRuntime: '2.1-to-3.8', v: version },
    }, res);
    return res;
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test('asset API converts the real anniu 2.1.27 JSON into a cacheable 3.8 response', async () => {
  const res = await requestConvertedAsset(source, 'success-fixture');
  assert.equal(res.code, 200);
  assert.equal(res.headers['content-type'], 'application/json; charset=utf-8');
  assert.equal(res.headers['x-spine-link-converted'], 'spine-2.1-json-to-3.8-json');
  assert.equal(res.headers['x-spine-link-conversion-loss-count'], '0');
  const served = JSON.parse(res.body.toString('utf8'));
  assert.equal(served.skeleton.spine, '3.8.99');
  assert.deepEqual(served.skins.map((skin) => skin.name), ['default']);
  assert.deepEqual(Object.keys(served.animations), ['animation', 'animation2', 'animation3']);
});

test('asset API rejects unsupported 2.1 semantics with HTTP 422 and never serves a partial conversion', async () => {
  const unsupported = structuredClone(source);
  unsupported.bones[1].inheritRotation = false;
  const res = await requestConvertedAsset(unsupported, 'unsupported-fixture');
  assert.equal(res.code, 422);
  assert.match(String(res.body), /SPINE_21_CONVERSION_UNSUPPORTED/);
  assert.match(String(res.body), /bones\[1\]\.inheritRotation/);
  assert.equal(res.headers['x-spine-link-converted'], undefined);
});
