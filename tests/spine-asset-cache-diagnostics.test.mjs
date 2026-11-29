import test from 'node:test';
import assert from 'node:assert/strict';
import {
  captureConversionDiagnostics,
  restoreConversionDiagnostics,
} from '../api/github-asset.js';

function response() {
  const headers = new Map();
  return {
    headers,
    setHeader(name, value) {
      headers.set(name.toLowerCase(), String(value));
      return this;
    },
    getHeader(name) {
      return headers.get(name.toLowerCase());
    },
  };
}

test('cached Spine 3.7 assets retain conversion diagnostics on warm memory-cache hits', () => {
  const converted = response();
  converted.setHeader('X-Spine-Link-Converted', 'spine-3.7-to-4.3-json');
  converted.setHeader('X-Spine-Link-Conversion-Loss-Count', '3');
  converted.setHeader('X-Spine-Link-Conversion-Max-Impact', 'control');
  converted.setHeader(
    'X-Spine-Link-Conversion-Warnings',
    'skeleton.scale.approximated@bones.root:control,skeleton.scale.approximated@bones.chain1:control,skeleton.scale.approximated@bones.bag3_7:control',
  );
  converted.setHeader('X-Spine-Link-Conversion-Policy', 'spine37-scale-control-v2');
  converted.setHeader('Cache-Control', 'public, max-age=31536000, immutable');

  const snapshot = captureConversionDiagnostics(converted);
  const warmCacheHit = response();
  restoreConversionDiagnostics(warmCacheHit, snapshot);

  assert.equal(warmCacheHit.getHeader('X-Spine-Link-Converted'), 'spine-3.7-to-4.3-json');
  assert.equal(warmCacheHit.getHeader('X-Spine-Link-Conversion-Loss-Count'), '3');
  assert.equal(warmCacheHit.getHeader('X-Spine-Link-Conversion-Max-Impact'), 'control');
  assert.equal(
    warmCacheHit.getHeader('X-Spine-Link-Conversion-Warnings'),
    converted.getHeader('X-Spine-Link-Conversion-Warnings'),
  );
  assert.equal(warmCacheHit.getHeader('X-Spine-Link-Conversion-Policy'), 'spine37-scale-control-v2');
  assert.equal(warmCacheHit.getHeader('Cache-Control'), undefined);
});

test('cache restoration leaves absent conversion diagnostics absent', () => {
  const responseWithoutConversion = response();
  const snapshot = captureConversionDiagnostics(responseWithoutConversion);
  const warmCacheHit = response();

  restoreConversionDiagnostics(warmCacheHit, snapshot);

  assert.deepEqual([...warmCacheHit.headers], []);
});
