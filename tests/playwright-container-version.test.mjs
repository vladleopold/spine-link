import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
const expected = '1.65.2';

test('Playwright package and lockfile are pinned to the same browser image release', () => {
  assert.equal(pkg.devDependencies?.playwright, expected);
  assert.equal(lock.packages?.['']?.devDependencies?.playwright, expected);
  assert.equal(lock.packages?.['node_modules/playwright']?.version, expected);
});

test('every Playwright container image matches the installed Playwright package', () => {
  const directory = path.join(root, '.github', 'workflows');
  const mismatches = [];
  for (const file of fs.readdirSync(directory).filter(name => name.endsWith('.yml') || name.endsWith('.yaml'))) {
    const content = fs.readFileSync(path.join(directory, file), 'utf8');
    for (const match of content.matchAll(/mcr\.microsoft\.com\/playwright:v([0-9.]+)-noble/g)) {
      if (match[1] !== expected) mismatches.push({ file, version: match[1] });
    }
  }
  assert.deepEqual(mismatches, []);
});
