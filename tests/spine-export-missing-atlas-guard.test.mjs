import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const renderer = readFileSync(new URL('../scripts/spine-export-webm.mjs', import.meta.url), 'utf8');

test('missing skeleton, atlas, or textures is rejected before atlas file access', () => {
  const guard = renderer.indexOf("if (!skeletonFile || !atlasFile || textureFiles.length === 0)");
  const atlasRead = renderer.indexOf("fs.readFileSync(atlasLocalPath, 'utf8')");
  assert.notEqual(guard, -1, 'source validation guard must exist');
  assert.notEqual(atlasRead, -1, 'atlas read must exist');
  assert.ok(guard < atlasRead, 'validate all source files before reading the atlas');
});
