import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findSetDirectories } from '../scripts/lib/source-set-discovery.mjs';

test('finds a Spine source set stored directly in the upload directory', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'spine-source-'));
  try {
    fs.writeFileSync(path.join(root, 'character.skel'), 'fixture');
    fs.writeFileSync(path.join(root, 'character.atlas'), 'fixture');
    fs.writeFileSync(path.join(root, 'character.png'), 'fixture');
    assert.deepEqual(findSetDirectories(root), [{ name: path.basename(root), path: root }]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('still discovers nested Spine source sets', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'spine-source-'));
  try {
    const nested = path.join(root, 'export');
    fs.mkdirSync(nested);
    fs.writeFileSync(path.join(nested, 'character.skel'), 'fixture');
    fs.writeFileSync(path.join(nested, 'character.atlas'), 'fixture');
    fs.writeFileSync(path.join(nested, 'character.png'), 'fixture');
    assert.deepEqual(findSetDirectories(root), [{ name: 'export', path: nested }]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
