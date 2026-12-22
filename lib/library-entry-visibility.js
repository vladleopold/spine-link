/**
 * Keep broken imports out of the public video gallery without deleting their
 * archive records. The archive remains the recovery/history surface.
 */
export function isPublicLibraryCardEligible(entry, { archive = false } = {}) {
  if (archive) return true;
  const previewStatus = String(entry?.previewStatus || '').toLowerCase();
  const webmStatus = String(entry?.webmStatus || '').toLowerCase();
  const conversionStatus = String(entry?.conversionStatus || '').toLowerCase();
  return !(
    previewStatus === 'blocked' ||
    webmStatus.startsWith('blocked') ||
    conversionStatus === 'failed'
  );
}
