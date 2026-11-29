/**
 * Server-side runtime bundle acceptance. Paths are relative to the upload root.
 * Atlas page declarations are resolved against uploaded texture paths so an
 * unrelated PNG cannot make an incomplete project look ready.
 */
function safeRelativePath(value) {
  const path = String(value || '').replace(/\\\\/g, '/').trim();
  if (!path || path.startsWith('/') || /^[a-z]:/i.test(path)) return '';
  const parts = path.split('/');
  if (parts.some(part => !part || part === '.' || part === '..' || /[\\x00-\\x1f]/.test(part))) return '';
  return parts.join('/');
}

function atlasPageNames(text) {
  const lines = String(text || '').replace(/^\\uFEFF/, '').replace(/\\r\\n?/g, '\\n').split('\\n').map(line => line.trim());
  const pages = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!/\\.(?:png|jpe?g|webp|dds)$/i.test(line)) continue;
    if (/(?:size|format|filter|repeat|pma)\\s*:/i.test(lines.slice(i + 1, i + 8).join('\\n'))) pages.push(line);
  }
  return pages;
}

export function inspectRuntimeAssetBundle(files) {
  const entries = (Array.isArray(files) ? files : []).filter(Boolean).map(file => ({
    path: safeRelativePath(file.path),
    content: typeof file.content === 'string' ? file.content : null,
    bytes: Number(file.bytes) || 0,
  }));
  const invalidPaths = entries.some(file => !file.path);
  const valid = entries.filter(file => file.path);
  const skeletons = valid.filter(file => /\\.(?:json|skel|bytes)$/i.test(file.path));
  const atlases = valid.filter(file => /\\.atlas(?:\\.txt)?$/i.test(file.path));
  const textures = valid.filter(file => /\\.(?:png|jpe?g|webp|dds)$/i.test(file.path));
  let validSkeleton = false;
  let skeletonVersion = '';
  let animations = [];
  for (const file of skeletons) {
    if (!/\\.json$/i.test(file.path) || file.content === null) {
      validSkeleton = true;
      continue;
    }
    try {
      const parsed = JSON.parse(file.content);
      if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.bones) || !parsed.bones.length) continue;
      validSkeleton = true;
      if (!skeletonVersion && typeof parsed.skeleton?.spine === 'string') skeletonVersion = parsed.skeleton.spine;
      if (!animations.length && parsed.animations && typeof parsed.animations === 'object' && !Array.isArray(parsed.animations)) {
        animations = Object.keys(parsed.animations).filter(name => name.trim());
      }
    } catch { /* invalid JSON is not a runtime skeleton */ }
  }

  const missingPages = [];
  let validAtlas = false;
  let unsafeAtlasPage = false;
  for (const atlas of atlases) {
    if (atlas.content === null) continue;
    const pages = atlasPageNames(atlas.content);
    if (!pages.length) continue;
    validAtlas = true;
    for (const page of pages) {
      const safePage = safeRelativePath(page);
      if (!safePage) {
        unsafeAtlasPage = true;
        continue;
      }
      const exact = valid.some(file => file.path.toLowerCase() === safePage.toLowerCase());
      const basenameMatches = textures.filter(file => file.path.split('/').pop().toLowerCase() === safePage.split('/').pop().toLowerCase());
      if (!exact && basenameMatches.length !== 1) missingPages.push(page);
    }
  }

  const missing = [
    ...(!skeletons.length ? ['skeleton'] : []),
    ...(!atlases.length ? ['atlas'] : []),
    ...(!textures.length ? ['texture'] : []),
    ...(skeletons.length && !validSkeleton ? ['valid-skeleton'] : []),
    ...(atlases.length && !validAtlas ? ['valid-atlas'] : []),
    ...(unsafeAtlasPage ? ['unsafe-atlas-page'] : []),
    ...(missingPages.length ? ['atlas-page-texture'] : []),
    ...(invalidPaths ? ['unsafe-path'] : []),
  ];
  return {
    accepted: missing.length === 0,
    skeleton: skeletons.length > 0,
    atlas: atlases.length > 0,
    textures: textures.length > 0,
    validSkeleton,
    validAtlas,
    invalidPaths,
    unsafeAtlasPage,
    missingPages: [...new Set(missingPages)],
    skeletonVersion,
    animations,
    missing,
  };
}

export function inspectRuntimeAssetSet(files) {
  const names = Array.isArray(files) ? files.map((f) => String(f || '').toLowerCase()) : [];
  const skeleton = names.some((f) => /\\.(?:json|skel)$/i.test(f));
  const atlas = names.some((f) => /\\.atlas(?:\\.txt)?$/i.test(f));
  const textures = names.some((f) => /\\.(?:png|jpe?g|webp|dds)$/i.test(f));
  const invalidPaths = names.some((file) =>
    !file || file.startsWith('/') || file.split('/').some((part) => !part || part === '.' || part === '..'));
  return {
    accepted: skeleton && atlas && textures && !invalidPaths,
    skeleton, atlas, textures, invalidPaths,
    missing: [
      ...(!skeleton ? ['skeleton'] : []),
      ...(!atlas ? ['atlas'] : []),
      ...(!textures ? ['texture'] : []),
      ...(invalidPaths ? ['unsafe-path'] : []),
    ],
  };
}
