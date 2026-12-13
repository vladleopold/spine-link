const SPINE_VERSION = /^\\d+\\.\\d+(?:\\.\\d+)?$/;

function readVarint(buffer, offset) {
  let value = 0;
  let shift = 0;
  let index = offset;
  for (let count = 0; count < 5 && index < buffer.length; count += 1) {
    const byte = buffer[index++];
    value |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) return { value: value >>> 0, nextIndex: index };
    shift += 7;
  }
  return null;
}

function inspectSpineBinaryHeader(buffer) {
  // Spine 4.x binary header: two 32-bit hash words, followed by a
  // length-prefixed version string, five floats and the nonessential flag.
  if (!Buffer.isBuffer(buffer) || buffer.length < 36) return null;
  const length = readVarint(buffer, 8);
  if (!length || length.value < 2 || length.value > 128) return null;

  const versionLength = length.value - 1;
  const versionEnd = length.nextIndex + versionLength;
  if (versionEnd + 21 > buffer.length) return null;

  const version = buffer.subarray(length.nextIndex, versionEnd).toString('utf8');
  if (!SPINE_VERSION.test(version)) return null;

  const metrics = [];
  for (let index = 0; index < 5; index += 1) {
    metrics.push(buffer.readFloatBE(versionEnd + index * 4));
  }
  const [x, y, width, height, referenceScale] = metrics;
  if (!metrics.every(Number.isFinite)) return null;
  if (Math.abs(x) > 1e9 || Math.abs(y) > 1e9) return null;
  if (width < 0 || height < 0 || width > 1e8 || height > 1e8) return null;
  if (referenceScale < 0 || referenceScale > 1e6) return null;

  const nonessential = buffer[versionEnd + 20];
  if (nonessential !== 0 && nonessential !== 1) return null;
  return { version };
}

function decodeUtf8EncodedLatin1(buffer, allowTruncatedTail) {
  const output = Buffer.allocUnsafe(buffer.length);
  let inputIndex = 0;
  let outputIndex = 0;
  let changed = false;

  while (inputIndex < buffer.length) {
    const byte = buffer[inputIndex];
    if (byte < 0x80) {
      output[outputIndex++] = byte;
      inputIndex += 1;
      continue;
    }

    // A Latin-1 byte 0x80..0xFF becomes exactly one UTF-8 pair C2/C3
    // when a binary file is accidentally decoded as Latin-1 and re-encoded
    // as UTF-8. Reject other UTF-8 sequences rather than guessing.
    if (byte !== 0xc2 && byte !== 0xc3) return null;
    if (inputIndex + 1 >= buffer.length) {
      if (allowTruncatedTail) break;
      return null;
    }
    const continuation = buffer[inputIndex + 1];
    if ((continuation & 0xc0) !== 0x80) return null;

    output[outputIndex++] = ((byte & 0x1f) << 6) | (continuation & 0x3f);
    inputIndex += 2;
    changed = true;
  }

  if (!changed) return null;
  return output.subarray(0, outputIndex);
}

/**
 * Restore Spine binary bytes that were accidentally decoded as Latin-1 and
 * written back as UTF-8. Only apply the repair when the restored bytes have a
 * structurally valid Spine 4.x binary header; otherwise preserve the input.
 *
 * allowTruncatedTail is for short HTTP Range reads used only for version
 * detection. Full asset responses must use the default strict mode.
 */
export function normalizeSpineBinaryEncoding(input, { allowTruncatedTail = false } = {}) {
  const original = Buffer.isBuffer(input) ? input : Buffer.from(input || []);
  const originalHeader = inspectSpineBinaryHeader(original);
  if (originalHeader) {
    return { buffer: original, repaired: false, version: originalHeader.version, encoding: 'identity' };
  }

  const decoded = decodeUtf8EncodedLatin1(original, allowTruncatedTail);
  if (!decoded) {
    return { buffer: original, repaired: false, version: '', encoding: 'identity' };
  }

  const repairedHeader = inspectSpineBinaryHeader(decoded);
  if (!repairedHeader) {
    return { buffer: original, repaired: false, version: '', encoding: 'identity' };
  }

  return {
    buffer: decoded,
    repaired: true,
    version: repairedHeader.version,
    encoding: 'utf8-latin1-restored-v1',
  };
}
