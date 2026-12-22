import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const css = fs.readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');

test('animation list is the first block in the portfolio edit sidebar', () => {
  const rule = css.match(/\.app-shell\.is-edit-page \.inspector > \.animation-list\s*\{([^}]*)\}/);
  assert.ok(rule, 'edit-page sidebar animation-list ordering rule exists');
  assert.match(rule[1], /order:\s*-10\s*!important;/, 'animation list must sort before every other sidebar block');
});
