export function decodeVaultHexKey(value) {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) return null;
  const bytes = new Uint8Array(32);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(value.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

export function readVaultCryptoMaterial(payload) {
  const row = Array.isArray(payload) ? payload[0] : payload;
  if (!row || typeof row !== 'object') return null;
  const encryptionKey = decodeVaultHexKey(row.encryption_key);
  const lookupKey = decodeVaultHexKey(row.lookup_hmac_key);
  if (!encryptionKey || !lookupKey) return null;
  return { encryptionKey, lookupKey };
}

export function supabaseServiceHeaders(serverKey) {
  if (!serverKey || typeof serverKey.key !== 'string' || !serverKey.key) {
    throw new TypeError('Supabase server key is unavailable');
  }
  const headers = {
    apikey: serverKey.key,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (serverKey.legacyJwt === true) {
    headers.Authorization = 'Bearer ' + serverKey.key;
  }
  return headers;
}
