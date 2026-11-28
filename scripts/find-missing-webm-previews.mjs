#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listCollectionFolders, readIndex } from './resolve-library.mjs';

const WEBM_SIGNATURE = Buffer.from([0x1a, 0x45, 0xdf, 0xa3]);
const VIDEO_FIELDS = ['webmPreview', 'webmPreviewMedium', 'webmPreviewLow'];

function repoRelativePath(value) {
  if (typeof value !== 'string' || !value.trim()) return '';
  try {
    const pathname = value.startsWith('http://') || value.startsWith('https://')
      ? new URL(value).pathname
      : value;
    const decoded = decodeURIComponent(pathname.split(/[?#]/, 1)[0]);
    const marker = '/assets/';
    const assetIndex = decoded.indexOf(marker);
    return assetIndex >= 0 ? decoded.slice(assetIndex + marker.length) : decoded.replace(/^\/+/, '');
  } catch {
    return '';
  }
}

function isValidWebm(repoRoot, relativePath) {
  if (!relativePath) return false;
  const absolute = path.resolve(repoRoot, relativePath);
  const relative = path.relative(path.resolve(repoRoot), absolute);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return false;
  try {
    const stat = fs.statSync(absolute);
    if (!stat.isFile() || stat.size < WEBM_SIGNATURE.length) return false;
    const fd = fs.openSync(absolute, 'r');
    try {
      const header = Buffer.alloc(WEBM_SIGNATURE.length);
      return fs.readSync(fd, header, 0, header.length, 0) === header.length && header.equals(WEBM_SIGNATURE);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
}

export function findMissingWebmPreviewIds(repoRoot) {
  const missing = [];
  for (const folder of listCollectionFolders(repoRoot)) {
    const entries = readIndex(repoRoot, folder) || [];
    for (const entry of entries) {
      if (!entry || typeof entry.id !== 'string' || !entry.id.trim()) continue;
      const candidates = [
        entry.webmPreviewPath,
        ...VIDEO_FIELDS.map((field) => repoRelativePath(entry[field])),
      ].filter(Boolean);
      const hasValidWebm = candidates.some((candidate) => isValidWebm(repoRoot, candidate));
      const staleStatus = entry.webmStatus !== 'ready' ||
        (typeof entry.previewStatus === 'string' && entry.previewStatus.startsWith('blocked'));
      // A valid file does not prove the public card can discover it. Re-dispatch
      // records whose index still marks the video unavailable so metadata can heal.
      if (!hasValidWebm || staleStatus) missing.push(entry.id);
    }
  }
  return [...new Set(missing)];
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isCli) {
  const ids = findMissingWebmPreviewIds(process.cwd());
  process.stdout.write(JSON.stringify(ids) + '\\n');
}
