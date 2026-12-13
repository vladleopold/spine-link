/**
 * Spine Editor project import. Project .spine is SOURCE, never a runtime
 * .skel: the licensed Spine Editor exporter must generate JSON+atlas first.
 * Relative image paths are retained so original attachment names survive.
 */
const relativePaths = new WeakMap();

export function rememberProjectFilePath(file, path) {
  if (file && typeof file === 'object') relativePaths.set(file, String(path || ''));
  return file;
}

export function projectFilePath(file) {
  return relativePaths.get(file) || String(file?.webkitRelativePath || file?.name || '');
}

export function isSpineProjectFile(file) {
  return /\.spine$/i.test(String(file?.name || ''));
}

export function isSpineZipArchive(file) {
  return /\.zip$/i.test(String(file?.name || ''));
}

export function shouldUseSpineProjectSourceImport(files, hasPendingProject = false, hasPendingImages = false) {
  const selected = Array.from(files || []);
  if (hasPendingProject || selected.some(isSpineProjectFile)) return true;
  // A runtime skeleton/atlas pair owns its adjacent images/ tree. Do not send
  // it into the source-project flow, which requires a proprietary .spine file.
  const hasRuntimeDescriptor = selected.some(file => /\.(json|skel|atlas(?:\.txt|\.docx)?)$/i.test(String(file?.name || '')));
  if (hasRuntimeDescriptor) return false;
  return Boolean(hasPendingImages) || selected.some(file => isSpineImageFile(file) &&
    /(^|\/)images\//i.test(projectFilePath(file).replace(/\\/g, '/')));
}

export function isSpineImageFile(file) {
  return /\.(png|jpe?g|webp|dds)$/i.test(String(file?.name || ''));
}

function safeParts(path) {
  const parts = String(path || '').replace(/\\/g, '/').split('/').filter(Boolean);
  if (parts.some(part => part === '.' || part === '..' || /[\0-\x1f]/.test(part))) {
    throw new Error('Invalid relative image path');
  }
  return parts;
}

export function normalizeProjectPath(file, relativePath = projectFilePath(file)) {
  if (isSpineProjectFile(file)) {
    const name = safeParts(file.name).pop();
    if (!name) throw new Error('Invalid Spine project name');
    return name;
  }
  if (!isSpineImageFile(file)) throw new Error('Only image assets can be used inside images/');
  const parts = safeParts(relativePath);
  if (!parts.length) throw new Error('Missing image path');
  const root = parts.findIndex(part => part.toLowerCase() === 'images');
  const suffix = root >= 0 ? parts.slice(root + 1) : parts.length > 1 ? parts.slice(1) : parts;
  if (!suffix.length) throw new Error('Empty images folder');
  const normalized = ['images', ...suffix].join('/');
  if (normalized.length > 500) throw new Error('Image path is too long');
  return normalized;
}

/**
 * Merge a multi-step source-project selection. Mobile pickers often cannot
 * select a directory, so textures must remain staged until the user commits
 * the complete bundle explicitly.
 */
export function mergeSpineProjectSelection(currentProject, currentImages, incomingFiles) {
  const projects = Array.from(incomingFiles || []).filter(isSpineProjectFile);
  if (projects.length > 1) {
    return { projectFile: currentProject || null, images: currentImages || [], ready: false,
      error: "Choose just one .spine project" };
  }

  const nextProject = projects[0] || currentProject || null;
  const resetImages = Boolean(projects.length && currentProject && projects[0] !== currentProject);
  const merged = new Map();
  for (const image of resetImages ? [] : (currentImages || [])) {
    merged.set(normalizeProjectPath(image).toLowerCase(), image);
  }
  for (const image of Array.from(incomingFiles || []).filter(isSpineImageFile)) {
    const key = normalizeProjectPath(image).toLowerCase();
    const previous = merged.get(key);
    if (previous) {
      // The browser emits both input and change for one picker selection.
      // Treat the same file event as idempotent, but reject a different file
      // that would overwrite the same destination path.
      const sameFile = previous.name === image.name &&
        Number(previous.size || 0) === Number(image.size || 0) &&
        Number(previous.lastModified || 0) === Number(image.lastModified || 0);
      if (sameFile) continue;
      return { projectFile: nextProject, images: [...merged.values()], ready: false,
        error: "Duplicate texture path: " + normalizeProjectPath(image) };
    }
    merged.set(key, image);
  }

  const images = [...merged.values()];
  let error = "";
  if (nextProject && images.length) {
    try { validateProjectSelection([nextProject, ...images]); }
    catch (cause) { error = cause instanceof Error ? cause.message : "Invalid images folder"; }
  }
  return { projectFile: nextProject, images, ready: Boolean(nextProject && images.length && !error), error };
}

export function validateProjectSelection(files) {
  const projectFiles = files.filter(isSpineProjectFile);
  const images = files.filter(isSpineImageFile);
  if (projectFiles.length !== 1) throw new Error('Select exactly one .spine project');
  if (!images.length) throw new Error('Select the images folder containing textures');
  const seen = new Set();
  const normalized = [projectFiles[0], ...images];
  for (const file of normalized) {
    const path = normalizeProjectPath(file);
    if (seen.has(path)) throw new Error('Duplicate texture path: ' + path);
    seen.add(path);
  }
  return normalized;
}

async function readEntry(entry, hierarchy = []) {
  if (!entry) return [];
  if (entry.isFile) {
    const file = await new Promise((resolve, reject) => entry.file(resolve, reject));
    rememberProjectFilePath(file, [...hierarchy, entry.name].join('/'));
    return [file];
  }
  if (!entry.isDirectory) return [];
  const reader = entry.createReader();
  const children = [];
  while (true) {
    const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
    if (!batch.length) break;
    children.push(...batch);
  }
  const paths = await Promise.all(children.map(child => readEntry(child, [...hierarchy, entry.name])));
  return paths.flat();
}

export async function readDroppedProjectEntries(entries) {
  const groups = await Promise.all(Array.from(entries || []).map(entry => readEntry(entry)));
  return groups.flat();
}


const ZIP_ALLOWED_FILE = /\.(spine|json|skel|atlas(?:\.txt|\.docx)?|txt|docx|png|jpe?g|webp|dds)$/i;
const ZIP_MAX_ENTRIES = 3000;
const ZIP_MAX_FILE_BYTES = 256 * 1024 * 1024;
const ZIP_MAX_TOTAL_BYTES = 1024 * 1024 * 1024;

function safeZipEntryPath(entry) {
  const original = String(entry.unsafeOriginalName || entry.name || '').replace(/\\/g, '/');
  if (!original || original.startsWith('/') || /^[a-z]:/i.test(original) ||
      original.split('/').some(part => part === '..' || part === '.' || /[\0-\x1f]/.test(part))) {
    throw new Error('ZIP contains an unsafe file path: ' + original.slice(0, 120));
  }
  const path = String(entry.name || '').replace(/\\/g, '/');
  if (!path || path.startsWith('/') || /^[a-z]:/i.test(path) ||
      path.split('/').some(part => part === '..' || part === '.' || /[\0-\x1f]/.test(part))) {
    throw new Error('ZIP contains an invalid file path');
  }
  return path.split('/').filter(Boolean).join('/');
}

/**
 * Expand Android-selected ZIP archives into ordinary File objects before the
 * existing Spine upload pipeline runs. ZIPs commonly contain a single wrapper
 * folder; image paths are retained so the existing images/ mapping can find
 * every nested texture without requiring Android's unsupported folder picker.
 */
export async function expandSpineZipArchives(selectedFiles) {
  const JSZip = (await import('jszip')).default;
  const output = [];
  for (const selected of Array.from(selectedFiles || [])) {
    if (!isSpineZipArchive(selected)) {
      output.push(selected);
      continue;
    }
    let archive;
    try {
      archive = await JSZip.loadAsync(selected, { checkCRC32: true });
    } catch {
      throw new Error('Cannot open ZIP archive. Re-create the ZIP and try again.');
    }
    const entries = Object.values(archive.files).filter(entry => !entry.dir);
    if (!entries.length) throw new Error('ZIP archive is empty');
    if (entries.length > ZIP_MAX_ENTRIES) throw new Error('ZIP contains too many files (maximum 3000)');
    let totalBytes = 0;
    const extracted = [];
    for (const entry of entries) {
      const path = safeZipEntryPath(entry);
      const parts = path.split('/');
      if (parts.some(part => part === '__MACOSX') || parts.at(-1) === '.DS_Store' || parts.at(-1) === 'Thumbs.db') continue;
      if (!ZIP_ALLOWED_FILE.test(path)) continue;
      const expectedBytes = Number(entry._data?.uncompressedSize || 0);
      if (expectedBytes > ZIP_MAX_FILE_BYTES) throw new Error('ZIP file is too large: ' + parts.at(-1));
      totalBytes += expectedBytes;
      if (totalBytes > ZIP_MAX_TOTAL_BYTES) throw new Error('ZIP expands beyond the 1 GB upload limit');
      const blob = await entry.async('blob');
      if (blob.size > ZIP_MAX_FILE_BYTES || totalBytes > ZIP_MAX_TOTAL_BYTES) {
        throw new Error('ZIP expands beyond the supported upload size');
      }
      const name = parts.at(-1);
      const file = new File([blob], name, {
        type: blob.type || ( /\.png$/i.test(name) ? 'image/png' : /\.jpe?g$/i.test(name) ? 'image/jpeg' : /\.webp$/i.test(name) ? 'image/webp' : 'application/octet-stream'),
        lastModified: Number(selected.lastModified || Date.now()),
      });
      rememberProjectFilePath(file, path);
      extracted.push(file);
    }
    if (!extracted.length) throw new Error('ZIP contains no supported Spine project, export, atlas or texture files');
    output.push(...extracted);
  }
  if (!output.length) throw new Error('No Spine files found in the selected ZIP');
  return output;
}


/**
 * Preserve paths from a JSON + atlas runtime ZIP. Remove only a single
 * common wrapper directory (for example Export/), never flatten images/.
 */
export function normalizeRuntimeBundlePath(file, files) {
  const paths = Array.from(files || []).map(item => safeParts(projectFilePath(item).replace(/\\\\/g, '/')));
  const first = paths[0]?.[0];
  const hasWrapper = Boolean(first && paths.every(parts => parts.length > 1 && parts[0] === first));
  let parts = safeParts(projectFilePath(file).replace(/\\\\/g, '/'));
  if (hasWrapper) parts = parts.slice(1);
  if (!parts.length) throw new Error('Invalid path in Spine runtime ZIP');
  const normalized = parts.join('/');
  if (normalized.length > 500) throw new Error('Runtime asset path is too long');
  return normalized;
}
