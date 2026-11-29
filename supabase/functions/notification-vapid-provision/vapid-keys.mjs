function encodeBase64Url(bytes) {
  let binary = '';
  for (const value of bytes) binary += String.fromCharCode(value);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function decodeBase64Url(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new TypeError('Invalid base64url value');
  }
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - value.length % 4) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

export async function createVapidKeyPair(cryptoImpl = globalThis.crypto) {
  if (!cryptoImpl?.subtle) throw new Error('WebCrypto is unavailable');

  const generated = await cryptoImpl.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  );
  const [publicJwk, privateJwk] = await Promise.all([
    cryptoImpl.subtle.exportKey('jwk', generated.publicKey),
    cryptoImpl.subtle.exportKey('jwk', generated.privateKey),
  ]);

  if (
    publicJwk.kty !== 'EC' || publicJwk.crv !== 'P-256' ||
    privateJwk.kty !== 'EC' || privateJwk.crv !== 'P-256' ||
    !publicJwk.x || !publicJwk.y || !privateJwk.d
  ) {
    throw new Error('WebCrypto returned an invalid P-256 keypair');
  }

  const x = decodeBase64Url(publicJwk.x);
  const y = decodeBase64Url(publicJwk.y);
  const d = decodeBase64Url(privateJwk.d);
  if (x.length !== 32 || y.length !== 32 || d.length !== 32) {
    throw new Error('WebCrypto returned an invalid P-256 key length');
  }

  const uncompressedPoint = new Uint8Array(65);
  uncompressedPoint[0] = 0x04;
  uncompressedPoint.set(x, 1);
  uncompressedPoint.set(y, 33);

  const result = {
    publicKey: encodeBase64Url(uncompressedPoint),
    privateKey: encodeBase64Url(d),
  };
  if (result.publicKey.length !== 87 || result.privateKey.length !== 43) {
    throw new Error('Generated VAPID keys do not match the Web Push wire format');
  }
  return result;
}
