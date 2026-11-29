import { sanitizeMetricIds } from './spine-metrics.js';

const LIBRARY_COLLECTION_PATTERN = /^library(?:_\d+)?$/;

export function isLibraryCollectionName(value) {
  return LIBRARY_COLLECTION_PATTERN.test(String(value || '').trim());
}

export function libraryCollectionFromPreviewPath(value = '') {
  const raw = String(value || '').trim();
  if (!raw || raw.split('/').some(part => part === '.' || part === '..')) return '';
  const first = raw.replace(/^\/+|\/+$/g, '').split('/')[0] || '';
  return isLibraryCollectionName(first) ? first : '';
}

/**
 * Resolve a bounded list of metric files from page-supplied entry metadata.
 * Missing/invalid per-entry paths use only the validated default collection;
 * this intentionally never scans the repository root.
 */
export function metricCollectionFoldersForIds(ids, collectionBasePaths = {}, fallbackBasePath = '') {
  const normalizedIds = sanitizeMetricIds(ids);
  const mapping = collectionBasePaths && typeof collectionBasePaths === 'object' && !Array.isArray(collectionBasePaths)
    ? collectionBasePaths
    : {};
  const fallback = isLibraryCollectionName(fallbackBasePath) ? String(fallbackBasePath).trim() : '';
  const folders = [];
  const seen = new Set();

  for (const id of normalizedIds) {
    const requested = isLibraryCollectionName(mapping[id]) ? String(mapping[id]).trim() : fallback;
    if (!requested || seen.has(requested)) continue;
    seen.add(requested);
    folders.push(requested);
  }
  return folders;
}

function encodedPath(value) {
  return String(value).split('/').map(part => encodeURIComponent(part)).join('/');
}

/** Read-only metrics snapshot: public raw GitHub CDN, no authenticated API quota. */
export async function readMetricsFromPublicCollections(settings, folders, fetchImpl = fetch) {
  const merged = { entries: {} };
  const uniqueFolders = [...new Set((Array.isArray(folders) ? folders : [])
    .filter(isLibraryCollectionName)
    .map(value => String(value).trim()))];

  await Promise.all(uniqueFolders.map(async folder => {
    const url = 'https://raw.githubusercontent.com/' +
      [settings.owner, settings.repo, settings.branch, folder, 'metrics.json'].map(encodedPath).join('/');
    try {
      const response = await fetchImpl(url, { signal: AbortSignal.timeout(12_000) });
      if (!response.ok) return;
      const payload = await response.json();
      const entries = payload && typeof payload === 'object' && payload.entries &&
        typeof payload.entries === 'object' && !Array.isArray(payload.entries)
        ? payload.entries
        : {};
      Object.assign(merged.entries, entries);
    } catch {
      // Metrics are supplementary; a missing/stale CDN snapshot must not break the page.
    }
  }));

  return merged;
}
