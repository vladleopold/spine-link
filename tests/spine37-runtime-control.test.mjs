import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectSpine37RuntimeControlState } from '../lib/spine37-runtime-control.js';

test('accepts only the identity runtime scale used by Spine-Link previews', () => {
  assert.deepEqual(
    inspectSpine37RuntimeControlState({ scaleX: 1, scaleY: 1 }),
    { supported: true, scaleX: 1, scaleY: 1, reason: '' },
  );
});

test('rejects non-unit runtime scale and negative scale that acts as a flip', () => {
  for (const skeleton of [
    { scaleX: 2, scaleY: 1 },
    { scaleX: 1, scaleY: 0.5 },
    { scaleX: -1, scaleY: 1 },
    { scaleX: 1, scaleY: -1 },
  ]) {
    assert.equal(inspectSpine37RuntimeControlState(skeleton).supported, false);
  }
});

test('fails closed when runtime scale state is missing or non-finite', () => {
  for (const skeleton of [null, {}, { scaleX: Number.NaN, scaleY: 1 }, { scaleX: 1, scaleY: Infinity }]) {
    const result = inspectSpine37RuntimeControlState(skeleton);
    assert.equal(result.supported, false);
    assert.notEqual(result.reason, '');
  }
});
