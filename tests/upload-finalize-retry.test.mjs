import test from 'node:test';
import assert from 'node:assert/strict';
import { retryPreCommitRateLimitedFinalization } from '../src/upload-finalize-retry.ts';

const preCommitRateLimit = (retryAfter = 42) => new Response(JSON.stringify({
  error: 'Storage read failed for library_02/index.json: 403 (API rate limit exceeded)',
  retryAfter,
}), { status: 429, headers: { 'Retry-After': String(retryAfter) } });

test('waits for the primary GitHub reset and retries a finalizer rejected before its index read', async () => {
  let calls = 0; const waits = [];
  const result = await retryPreCommitRateLimitedFinalization(
    async () => ++calls === 1 ? preCommitRateLimit(42) : new Response(JSON.stringify({ ok: true, indexed: true }), { status: 200 }),
    { sleep: async ms => waits.push(ms) },
  );
  assert.equal(result.status, 200); assert.equal(calls, 2); assert.deepEqual(waits, [42000]);
});

test('does not replay when the rate limit happened during or after a write', async () => {
  let calls = 0; const waits = [];
  const result = await retryPreCommitRateLimitedFinalization(async () => {
    calls++; return new Response(JSON.stringify({ error: 'Storage write failed for library_02/index.json: 403', retryAfter: 42 }), { status: 429, headers: { 'Retry-After': '42' } });
  }, { sleep: async ms => waits.push(ms) });
  assert.equal(result.status, 429); assert.equal(calls, 1); assert.deepEqual(waits, []);
});

test('keeps the original response readable when the retry window exceeds the budget', async () => {
  let calls = 0;
  const result = await retryPreCommitRateLimitedFinalization(async () => { calls++; return preCommitRateLimit(3601); }, { maxWaitSeconds: 3600, sleep: async () => assert.fail('must not sleep') });
  assert.equal(result.status, 429); assert.equal(calls, 1); assert.equal((await result.json()).retryAfter, 3601);
});

test('does not retry unrelated rate limits or transient HTTP responses', async () => {
  for (const [status, body] of [[429, { error: 'Too many requests', retryAfter: 5 }], [503, { error: 'Storage read failed for library_02/index.json: 403', retryAfter: 5 }], [409, { error: 'Storage read failed for library_02/index.json: 409', retryAfter: 5 }]]) {
    let calls = 0;
    const result = await retryPreCommitRateLimitedFinalization(async () => { calls++; return new Response(JSON.stringify(body), { status, headers: { 'Retry-After': '5' } }); }, { sleep: async () => assert.fail('must not sleep') });
    assert.equal(result.status, status); assert.equal(calls, 1);
  }
});

test('caps finalization retry attempts and cumulative wait time', async () => {
  let calls = 0; const waits = [];
  const result = await retryPreCommitRateLimitedFinalization(async () => { calls++; return preCommitRateLimit(2); }, { maxAttempts: 3, maxWaitSeconds: 2, sleep: async ms => waits.push(ms) });
  assert.equal(result.status, 429); assert.equal(calls, 2); assert.deepEqual(waits, [2000]);
});
