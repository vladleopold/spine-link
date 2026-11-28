const WEBM_SIGNATURE = Buffer.from([0x1a, 0x45, 0xdf, 0xa3]);

export function inspectWebmHttpResponse({ status, contentType, bytes }) {
  if (![200, 206].includes(Number(status))) return { ok: false, reason: 'http-status' };
  const mime = String(contentType || '').split(';', 1)[0].trim().toLowerCase();
  if (mime !== 'video/webm') return { ok: false, reason: 'content-type' };
  const payload = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes || []);
  if (payload.length < WEBM_SIGNATURE.length ||
      !payload.subarray(0, WEBM_SIGNATURE.length).equals(WEBM_SIGNATURE)) {
    return { ok: false, reason: 'signature' };
  }
  return { ok: true, reason: null };
}

export function inspectWebmProbeOutput(output) {
  let parsed;
  try {
    parsed = JSON.parse(String(output));
  } catch {
    return { ok: false, reason: 'probe-output' };
  }
  const video = Array.isArray(parsed?.streams)
    ? parsed.streams.find((stream) => stream?.codec_type === 'video')
    : null;
  if (!video) return { ok: false, reason: 'video-stream' };
  if (!(Number(video.width) > 0) || !(Number(video.height) > 0)) {
    return { ok: false, reason: 'dimensions' };
  }
  return { ok: true, reason: null };
}
