import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectRuntimeAssetBundle } from '../lib/runtime-acceptance.js';

const atlas = `anniu.png
size: 1024, 1024
format: RGBA8888
filter: Linear,Linear
repeat: none
`;

test('accepts complete Spine 2.1 JSON, atlas and matching page texture', () => {
  const result = inspectRuntimeAssetBundle([
    { path: 'anniu.json', content: JSON.stringify({
      skeleton: { spine: '2.1.27', width: 1024, height: 1024 },
      bones: [{ name: 'root' }],
      animations: { animation: {}, animation2: {}, animation3: {} },
    }) },
    { path: 'anniu.atlas', content: atlas },
    { path: 'anniu.png', bytes: 128 },
  ]);
  assert.equal(result.accepted, true);
  assert.equal(result.skeletonVersion, '2.1.27');
  assert.deepEqual(result.animations, ['animation', 'animation2', 'animation3']);
  assert.deepEqual(result.missingPages, []);
});

test('rejects a runtime bundle when an atlas page texture is missing', () => {
  const result = inspectRuntimeAssetBundle([
    { path: 'anniu.json', content: JSON.stringify({ skeleton: { spine: '2.1.27' }, bones: [{ name: 'root' }], animations: { animation: {} } }) },
    { path: 'anniu.atlas', content: atlas },
  ]);
  assert.equal(result.accepted, false);
  assert.deepEqual(result.missingPages, ['anniu.png']);
});

test('rejects malformed JSON skeletons instead of accepting the extension alone', () => {
  const result = inspectRuntimeAssetBundle([
    { path: 'anniu.json', content: '{not json' },
    { path: 'anniu.atlas', content: atlas },
    { path: 'anniu.png', bytes: 128 },
  ]);
  assert.equal(result.accepted, false);
  assert.ok(result.missing.includes('valid-skeleton'));
});

test('rejects atlas pages that escape the upload root', () => {
  const result = inspectRuntimeAssetBundle([
    { path: 'anniu.json', content: JSON.stringify({ skeleton: { spine: '2.1.27' }, bones: [{ name: 'root' }], animations: { animation: {} } }) },
    { path: 'anniu.atlas', content: '../anniu.png\nsize: 1, 1\nformat: RGBA8888\nfilter: Linear,Linear\nrepeat: none\n' },
    { path: 'anniu.png', bytes: 128 },
  ]);
  assert.equal(result.accepted, false);
  assert.ok(result.missing.includes('unsafe-atlas-page'));
});
