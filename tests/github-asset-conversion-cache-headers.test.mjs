import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import handler from '../api/github-asset.js';

const source = JSON.parse(readFileSync(new URL('./fixtures/anniu-2.1.27.json', import.meta.url), 'utf8'));
const path = 'library_02/anniu-2026-10-24T02-06-22-726Z/anniu.json.spine38';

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

test('asset API preserves conversion diagnostics on an in-memory cache hit', async () => {
  const originalFetch = globalThis.fetch;
  const version = 'conversion-cache-regression-' + randomUUID();
  let fetchCalls = 0;
  globalThis.fetch = async (input) => {
    fetchCalls += 1;
    assert.match(String(input), /contents\/library_02\/anniu-2026-10-24T02-06-22-726Z\/anniu\.json\?ref=main/);
    const bytes = Buffer.from(JSON.stringify(source), 'utf8');
    return {
      ok: true,
      status: 200,
      json: async () => ({
        content: bytes.toString('base64'),
        encoding: 'base64',
        size: bytes.length,
        sha: 'conversion-cache-fixture',
      }),
    };
  };

  const request = () => ({
    method: 'GET',
    headers: {},
    query: { path, spineRuntime: '2.1-to-3.8', v: version },
  });

  try {
    const cold = response();
    await handler(request(), cold);
    const warm = response();
    await handler(request(), warm);

    assert.equal(cold.code, 200);
    assert.equal(warm.code, 200);
    assert.equal(warm.headers['x-spine-link-asset-memory'], 'hit');
    for (const [header, expected] of [
      ['x-spine-link-converted', 'spine-2.1-json-to-3.8-json'],
      ['x-spine-link-conversion-loss-count', '0'],
    ]) {
      assert.equal(cold.headers[header], expected, 'cold conversion response header ' + header);
      assert.equal(warm.headers[header], expected, 'cached conversion response must retain ' + header);
    }
    assert.equal(fetchCalls, 1, 'cache hit must not fetch or reconvert the original GitHub asset');
    assert.deepEqual(
      JSON.parse(warm.body.toString('utf8')),
      JSON.parse(cold.body.toString('utf8')),
      'cached response must return the same converted payload',
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
