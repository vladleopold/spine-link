export function indexedFilePath(file) {
  if (typeof file === 'string') return file;
  if (!file || typeof file !== 'object') return '';
  return String(file.path || file.relativePath || file.filePath || file.name || '');
}

export function previewIndexPath(basePath, entryId) {
  const base = String(basePath || '').replace(/^\/+|\/+$/g, '');
  const id = String(entryId || '').trim();
  if (base === 'library_01') {
    const prefix = id.slice(0, 1).toLowerCase() || '_';
    return `${base}/preview-index/${prefix}.json`;
  }
  return `${base}/index.json`;
}

/**
 * Find one directory containing a complete Spine runtime set.
 *
 * A licensed .spine export is commonly stored under <upload>/export/, while
 * source textures remain under <upload>/images/. Do not combine files from
 * separate directories: the skeleton, atlas and atlas page textures must
 * resolve together for the player.
 */
export async function findRuntimeAssetDirectory(rootPath, listDirectory, maxDepth = 3) {
  const root = String(rootPath || '').trim().replace(/^\/+|\/+$/g, '');
  if (!root || typeof listDirectory !== 'function') return '';
  const depthLimit = Math.max(0, Math.min(6, Number(maxDepth) || 0));
  const queue = [{ path: root, depth: 0 }];
  const visited = new Set();

  while (queue.length && visited.size < 64) {
    const current = queue.shift();
    if (!current || visited.has(current.path)) continue;
    visited.add(current.path);

    let items;
    try {
      items = await listDirectory(current.path);
    } catch {
      continue;
    }
    if (!Array.isArray(items)) continue;

    const files = items
      .filter(item => item?.type === 'file')
      .map(item => String(item.name || '').toLowerCase());
    const hasSkeleton = files.some(name => /\.(?:json|skel)$/.test(name));
    const hasAtlas = files.some(name => /\.atlas(?:\.txt|\.docx)?$/.test(name));
    const hasTexture = files.some(name => /\.(?:png|jpe?g|webp|dds)$/.test(name));
    if (hasSkeleton && hasAtlas && hasTexture) return current.path;

    if (current.depth >= depthLimit) continue;
    for (const item of items) {
      if (item?.type !== 'dir') continue;
      const name = String(item.name || '').trim();
      if (!name || name === '.' || name === '..' || name.includes('/') || name.includes('\\')) continue;
      queue.push({ path: current.path + '/' + name, depth: current.depth + 1 });
    }
  }

  return '';
}

/**
 * The collection resolver includes one speculative next shard at the front of
 * its search order. Refresh every live collection after a miss so a stale Raw
 * CDN response for the actual current shard cannot be hidden by that probe.
 * The large historical library_01 shard remains on its compact lookup path.
 */
export function shouldRefreshPreviewIndexOnMiss(basePath) {
  return String(basePath || '') !== 'library_01';
}
