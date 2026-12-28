import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

export function trimBlackLead(filePath, { label = path.basename(filePath), log = () => {} } = {}) {
  if (!filePath || !fs.existsSync(filePath)) return { trimmed: false, cut: 0 };

  const detection = spawnSync('ffmpeg', [
    '-hide_banner', '-i', filePath,
    '-vf', 'blackdetect=d=0.08:pix_th=0.02',
    '-an', '-f', 'null', '-',
  ], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });

  if (detection.error || detection.status !== 0) {
    log(`Black lead detection skipped for ${label}: ffmpeg detection unavailable`);
    return { trimmed: false, cut: 0 };
  }

  const output = `${detection.stdout || ''}\n${detection.stderr || ''}`;
  const match = output.match(/black_start:\s*0(?:\.0+)?\s+black_end:\s*([0-9.]+)/);
  if (!match) return { trimmed: false, cut: 0 };

  const seconds = Number(match[1]);
  if (!Number.isFinite(seconds) || seconds <= 0.04) return { trimmed: false, cut: 0 };

  const tempPath = `${filePath}.trimmed.webm`;
  const trim = spawnSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-ss', String(seconds), '-i', filePath,
    '-map', '0', '-c', 'copy', tempPath,
  ], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });

  if (trim.error || trim.status !== 0 || !fs.existsSync(tempPath) || fs.statSync(tempPath).size < 100) {
    try { fs.rmSync(tempPath, { force: true }); } catch {}
    log(`Black lead trim skipped for ${label}: remux failed`);
    return { trimmed: false, cut: 0 };
  }

  fs.renameSync(tempPath, filePath);
  log(`Removed ${seconds.toFixed(3)}s of flat black lead from ${label}`);
  return { trimmed: true, cut: seconds };
}
