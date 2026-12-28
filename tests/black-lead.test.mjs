import test from 'node:test';
import assert from 'node:assert/strict';

test('black lead helper is importable and safely ignores a missing input', async () => {
  const { trimBlackLead } = await import('../scripts/lib/black-lead.mjs');
  assert.equal(typeof trimBlackLead, 'function');
  assert.deepEqual(trimBlackLead('/tmp/does-not-exist-preview.webm'), { trimmed: false, cut: 0 });
});
