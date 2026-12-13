import { isValidSpineAtlasHeader } from './spine-atlas-integrity.js';
import { selectSpineRuntimeSkeleton } from './spine-runtime-file-selection.js';

const imagePattern = /\.(png|jpe?g|webp|dds)$/i;
const skeletonPattern = /\.(json|skel)$/i;
const atlasPattern = /\.atlas(?:\.txt|\.docx)?$/i;

function pathOf(file) {
  return String(file?.webkitRelativePath || file?.name || '').replace(/\\/g, '/');
}

function basename(path) {
  return String(path || '').split('/').pop().toLowerCase();
}

export function mergeSpineUploadFiles(existing = [], incoming = []) {
  const merged = new Map();
  for (const file of [...existing, ...incoming]) {
    if (!file || typeof file.name !== 'string') continue;
    const key = pathOf(file).toLowerCase();
    if (!merged.has(key)) merged.set(key, file);
  }
  return [...merged.values()];
}

export function extractSpineAtlasPages(text) {
  const lines = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  const pages = [];
  for (let i = 0; i < lines.length - 1; i++) {
    const pageName = lines[i].trim();
    // In Spine atlas syntax, page-level size is unindented; region-level
    // size is indented. This avoids mistaking a region named "*.png" for a page.
    if (imagePattern.test(pageName) && /^size\s*:/i.test(lines[i + 1])) {
      pages.push(pageName);
      i += 1;
    }
  }
  return [...new Set(pages)];
}

export async function inspectSpineRuntimeBundle(files = []) {
  let skeletons = files.filter(file => skeletonPattern.test(file.name));
  const atlases = files.filter(file => atlasPattern.test(file.name));
  // ZIP exports may include manifest.json, project.animation.json and other
  // metadata. When several JSON files exist, prefer the real skeleton whose
  // basename matches the sole atlas; keep rejecting ambiguous bundles.
  if (skeletons.length > 1 && atlases.length === 1) {
    const matched = selectSpineRuntimeSkeleton(skeletons, atlases[0].name);
    const atlasBase = atlases[0].name.replace(/\.atlas(?:\.txt|\.docx)?$/i, '').toLowerCase();
    const matchedBase = String(matched?.name || '').replace(/\.(?:skel|bytes|json)$/i, '').toLowerCase();
    if (matched && matchedBase === atlasBase) skeletons = [matched];
  }
  const textures = files.filter(file => imagePattern.test(file.name));
  const result = { status: 'waiting', skeletons: skeletons.map(x => x.name), atlases: atlases.map(x => x.name),
    textures: textures.map(x => x.name), required: [], missing: [], unexpected: [], error: '' };

  if (skeletons.length > 1 || atlases.length > 1) {
    result.status = 'invalid';
    result.error = 'Нужен ровно один skeleton и один atlas.';
    return result;
  }
  if (!skeletons.length || !atlases.length) {
    result.missing = [...(!skeletons.length ? ['skeleton JSON/SKEL'] : []), ...(!atlases.length ? ['atlas'] : [])];
    return result;
  }

  const skeleton = skeletons[0];
  if (/\.json$/i.test(skeleton.name)) {
    try {
      const parsed = JSON.parse(await skeleton.text());
      if (!parsed || typeof parsed !== 'object' || (!parsed.skeleton && !Array.isArray(parsed.bones))) {
        throw new Error('JSON does not look like a Spine skeleton');
      }
    } catch (error) {
      result.status = 'invalid';
      result.error = error instanceof Error ? error.message : 'Invalid Spine JSON';
      return result;
    }
  }

  const atlasText = await atlases[0].slice(0, 2_000_000).text();
  if (!isValidSpineAtlasHeader(atlasText)) {
    result.status = 'invalid';
    result.error = 'Atlas повреждён или не содержит объявлений страниц текстур.';
    return result;
  }
  const pages = extractSpineAtlasPages(atlasText);
  if (!pages.length) {
    result.status = 'invalid';
    result.error = 'Не удалось определить страницы PNG/JPG в atlas.';
    return result;
  }
  result.required = pages;
  const available = new Map();
  for (const texture of textures) {
    const key = basename(pathOf(texture));
    if (!available.has(key)) available.set(key, []);
    available.get(key).push(texture);
  }
  result.missing = pages.filter(page => !available.has(basename(page)));
  result.unexpected = textures.filter(texture => !pages.some(page => basename(page) === basename(pathOf(texture))))
    .map(texture => texture.name);
  const duplicates = pages.filter(page => (available.get(basename(page)) || []).length > 1);
  if (duplicates.length || result.unexpected.length) {
    result.status = 'invalid';
    result.error = duplicates.length ? 'Для страницы atlas выбрано несколько одноимённых текстур.' :
      'Выбраны лишние PNG/текстуры, которых нет в atlas.';
    return result;
  }
  if (result.missing.length) return result;
  result.status = 'ready';
  return result;
}

export async function expandSpineZipFiles(files = []) {
  const archives = files.filter(file => /\.zip$/i.test(file.name));
  if (!archives.length) return files;
  const ordinary = files.filter(file => !/\.zip$/i.test(file.name));
  const { default: JSZip } = await import('jszip');
  const expanded = [...ordinary];
  for (const archive of archives) {
    const zip = await JSZip.loadAsync(await archive.arrayBuffer());
    const entries = Object.values(zip.files).filter(entry => !entry.dir &&
      /\.(spine|json|skel|atlas(?:\.txt|\.docx)?|png|jpe?g|webp|dds)$/i.test(entry.name));
    if (!entries.length) throw new Error('ZIP does not contain Spine skeleton, atlas or texture files.');
    for (const entry of entries) {
      const path = entry.name.replace(/\\/g, '/');
      if (!path || path.startsWith('/') || path.split('/').some(part => !part || part === '.' || part === '..')) {
        throw new Error('ZIP contains an unsafe file path.');
      }
      const blob = await entry.async('blob');
      const name = path.split('/').pop() || '';
      const file = new File([blob], name, { type: blob.type || 'application/octet-stream', lastModified: archive.lastModified });
      Object.defineProperty(file, 'webkitRelativePath', { configurable: true, value: path });
      expanded.push(file);
    }
  }
  return expanded;
}
