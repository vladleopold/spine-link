import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSpineBinaryEncoding } from '../lib/spine-binary-encoding.js';

function makeSpine42Header() {
  const hash = Buffer.from([0xd3, 0x69, 0x65, 0x1e, 0xe5, 0x1f, 0x9e, 0x18]);
  const version = Buffer.from('4.2.08', 'utf8');
  const versionLength = Buffer.from([version.length + 1]);
  const metrics = Buffer.alloc(20);
  metrics.writeFloatBE(-2490.0659, 0);
  metrics.writeFloatBE(-2583.0129, 4);
  metrics.writeFloatBE(9026.0664, 8);
  metrics.writeFloatBE(5333.013, 12);
  metrics.writeFloatBE(0.01, 16);
  return Buffer.concat([hash, versionLength, version, metrics, Buffer.from([1, 0, 0, 0])]);
}

function encodeBinaryBytesAsUtf8Latin1(binary) {
  return Buffer.from(binary.toString('latin1'), 'utf8');
}

test('restores a Spine 4.2 binary that was incorrectly re-encoded from Latin-1 as UTF-8', () => {
  const original = makeSpine42Header();
  const stored = encodeBinaryBytesAsUtf8Latin1(original);

  const result = normalizeSpineBinaryEncoding(stored);

  assert.equal(result.repaired, true);
  assert.equal(result.version, '4.2.08');
  assert.equal(result.encoding, 'utf8-latin1-restored-v1');
  assert.deepEqual(result.buffer, original);
});

test('leaves an already valid Spine binary byte-for-byte unchanged', () => {
  const original = makeSpine42Header();

  const result = normalizeSpineBinaryEncoding(original);

  assert.equal(result.repaired, false);
  assert.equal(result.version, '4.2.08');
  assert.deepEqual(result.buffer, original);
});

test('recognizes a repaired Spine binary from a truncated HTTP Range prefix', () => {
  const original = Buffer.concat([makeSpine42Header(), Buffer.from([0xd3])]);
  const stored = encodeBinaryBytesAsUtf8Latin1(original);
  const prefix = stored.subarray(0, stored.length - 1);

  const result = normalizeSpineBinaryEncoding(prefix, { allowTruncatedTail: true });

  assert.equal(result.repaired, true);
  assert.equal(result.version, '4.2.08');
});

test('does not rewrite ordinary JSON or unrelated UTF-8 text', () => {
  const input = Buffer.from('{"skeleton":{"spine":"4.2.08"},"bones":[]}', 'utf8');

  const result = normalizeSpineBinaryEncoding(input);

  assert.equal(result.repaired, false);
  assert.deepEqual(result.buffer, input);
});
