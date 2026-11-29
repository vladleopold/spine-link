function toBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export async function createNotificationKeyMaterial(cryptoImpl = globalThis.crypto) {
  if (!cryptoImpl?.subtle || typeof cryptoImpl.getRandomValues !== "function") {
    throw new Error("Web Crypto is required to provision notification keys");
  }

  const encryptionBytes = cryptoImpl.getRandomValues(new Uint8Array(32));
  const keyPair = await cryptoImpl.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const publicBytes = new Uint8Array(
    await cryptoImpl.subtle.exportKey("raw", keyPair.publicKey),
  );
  const privateJwk = await cryptoImpl.subtle.exportKey("jwk", keyPair.privateKey);

  if (publicBytes.length !== 65 || publicBytes[0] !== 4 ||
      typeof privateJwk.d !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(privateJwk.d)) {
    throw new Error("Web Crypto returned an invalid P-256 key pair");
  }

  return {
    encryptionKey: toBase64Url(encryptionBytes),
    vapidPublicKey: toBase64Url(publicBytes),
    vapidPrivateKey: privateJwk.d,
  };
}
