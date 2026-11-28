import test from 'node:test';
import assert from 'node:assert/strict';
import {
  inspectWebmHttpResponse,
  inspectWebmProbeOutput,
} from '../scripts/lib/public-webm-audit.mjs';

const EBML = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x00]);

test('accepts a public WebM range response with the correct MIME type and EBML signature', () => {
  assert.deepEqual(inspectWebmHttpResponse({
    status: 206,
    contentType: 'video/webm',
    bytes: EBML,
  }), { ok: true, reason: null });
});

test('rejects a missing public asset even when an error body starts with arbitrary bytes', () => {
  assert.equal(inspectWebmHttpResponse({
    status: 404,
    contentType: 'text/html',
    bytes: EBML,
  }).ok, false);
});

test('rejects an EBML file served with the wrong content type', () => {
  assert.deepEqual(inspectWebmHttpResponse({
    status: 200,
    contentType: 'application/octet-stream',
    bytes: EBML,
  }), { ok: false, reason: 'content-type' });
});

test('rejects a video/webm response with a non-WebM payload', () => {
  assert.deepEqual(inspectWebmHttpResponse({
    status: 200,
    contentType: 'video/webm; charset=binary',
    bytes: Buffer.from('not a webm'),
  }), { ok: false, reason: 'signature' });
});

test('accepts ffprobe output only when it contains a decodable video stream with dimensions', () => {
  assert.deepEqual(inspectWebmProbeOutput(JSON.stringify({
    streams: [{ codec_type: 'video', codec_name: 'vp9', width: 640, height: 360 }],
  })), { ok: true, reason: null });
});

test('rejects ffprobe output without a video stream or usable dimensions', () => {
  assert.deepEqual(inspectWebmProbeOutput(JSON.stringify({
    streams: [{ codec_type: 'audio', codec_name: 'opus' }],
  })), { ok: false, reason: 'video-stream' });
  assert.deepEqual(inspectWebmProbeOutput(JSON.stringify({
    streams: [{ codec_type: 'video', codec_name: 'vp9', width: 0, height: 360 }],
  })), { ok: false, reason: 'dimensions' });
  assert.deepEqual(inspectWebmProbeOutput('not json'), { ok: false, reason: 'probe-output' });
});
