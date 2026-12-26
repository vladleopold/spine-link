import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../src/SpineApp.tsx', import.meta.url), 'utf8');
const asideStart = source.indexOf('<aside className="inspector">');
const animationStart = source.indexOf('<div className="animation-list">', asideStart);
const treeStart = source.indexOf('<div className="tree-panel-top">', asideStart);

test('animation list is the first panel in the editor sidebar', () => {
  assert.ok(asideStart >= 0, 'editor sidebar must exist');
  assert.ok(animationStart > asideStart, 'animation list must be inside the editor sidebar');
  assert.ok(treeStart > animationStart, 'animation list must precede the tree panel');
});
