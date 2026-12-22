import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../src/SpineApp.tsx', import.meta.url), 'utf8');
const effectStart = source.indexOf('const editEntryId = editEntryIdFromLocation();');
const effectEnd = source.indexOf('const loadEditableEntry = async () => {', effectStart);
const guardBlock = source.slice(effectStart, effectEnd);

test('portfolio edit loader waits for Google or anonymous auth before consuming its one-shot guard', () => {
  assert.notEqual(effectStart, -1, 'edit route effect exists');
  assert.notEqual(effectEnd, -1, 'edit route loader exists');
  const authGuard = guardBlock.indexOf('if (!googleIdToken && !anonymousAccount) return;');
  const consumedGuard = guardBlock.indexOf('editEntryLoadedRef.current = true;');
  assert.notEqual(authGuard, -1, 'auth readiness guard exists');
  assert.notEqual(consumedGuard, -1, 'one-shot guard exists');
  assert.ok(authGuard < consumedGuard, 'auth must be ready before one-shot guard is consumed');
});
