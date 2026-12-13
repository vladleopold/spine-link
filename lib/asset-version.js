export function cleanAssetVersion(value = '') {
  return String(value || '')
    .trim()
    .replace(/[^a-z0-9._-]/gi, '-')
    .replace(/-+/g, '-')
    .slice(0, 120);
}

// Bump this when a previously cached /assets response must be fetched again.
// The cache epoch is part of every entry asset URL, so browsers, service workers,
// the Vercel CDN, and the function memory cache all get a distinct cache key.
const assetCacheEpoch = 'spine-assets-v2';

export function assetVersionForEntry(entry = {}, fallback = '') {
  const webmAt = String(entry?.webmGeneratedAt || '').trim();
  const posterAt = String(entry?.posterGeneratedAt || '').trim();
  const hasWebm = webmAt && webmAt !== 'null' && webmAt !== 'undefined';
  const hasPoster = posterAt && posterAt !== 'null' && posterAt !== 'undefined';
  const sourceVersion = cleanAssetVersion(
    (hasWebm ? `${webmAt}-` : '') +
      (hasPoster ? `${posterAt}-` : '') +
      (entry?.sourceProof?.proofHash ||
        entry?.blockchainAnchor?.sourceProofHash ||
        entry?.blockchainAnchor?.anchorHash ||
        entry?.uploadedAt ||
        entry?.id ||
        fallback),
  );
  return sourceVersion ? `${assetCacheEpoch}-${sourceVersion}`.slice(0, 120) : '';
}

export function appendAssetVersion(url = '', version = '') {
  const cleanUrl = String(url || '').trim();
  const suppliedVersion = cleanAssetVersion(version);
  const cleanVersion = suppliedVersion
    ? suppliedVersion.startsWith(`${assetCacheEpoch}-`)
      ? suppliedVersion
      : cleanAssetVersion(`${assetCacheEpoch}-${suppliedVersion}`)
    : '';
  if (!cleanUrl || !cleanVersion || /[?&]v=/i.test(cleanUrl) || !/\/assets\//i.test(cleanUrl)) return cleanUrl;
  return `${cleanUrl}${cleanUrl.includes('?') ? '&' : '?'}v=${encodeURIComponent(cleanVersion)}`;
}
