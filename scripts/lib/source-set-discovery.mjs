import fs from 'node:fs';
import path from 'node:path';

function hasSpineSourceFiles(directory) {
  try {
    const files = fs.readdirSync(directory, { withFileTypes: true })
      .filter(entry => entry.isFile())
      .map(entry => entry.name);
    return files.some(file => /\.(json|skel)$/i.test(file))
      && files.some(file => /\.(atlas|atlas\.txt|atlas\.docx)$/i.test(file))
      && files.some(file => /\.(png|jpg|jpeg|webp)$/i.test(file));
  } catch {
    return false;
  }
}

export function findSetDirectories(baseDir) {
  const results = [];
  if (hasSpineSourceFiles(baseDir)) {
    results.push({ name: path.basename(baseDir), path: baseDir });
  }
  try {
    for (const entry of fs.readdirSync(baseDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const directory = path.join(baseDir, entry.name);
      if (hasSpineSourceFiles(directory)) results.push({ name: entry.name, path: directory });
    }
  } catch {}
  return results;
}
