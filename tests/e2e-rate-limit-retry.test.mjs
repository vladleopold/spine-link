import test from 'node:test';
import assert from 'node:assert/strict';
import { retryRateLimitedE2EAction } from '../scripts/lib/e2e-rate-limit-retry.mjs';

test('waits for the GitHub primary rate-limit reset before retrying a pre-commit finalizer', async () => {
  let calls = 0;
  const sleeps = [];
  const result = await retryRateLimitedE2EAction('background-finalize-fast', async () => {
    calls++;
    return calls === 1
      ? {
          status: 429,
          ok: false,
          data: {
            ok: false,
            error: 'Storage read failed for library_02/index.json: 403 (API rate limit exceeded)',
            retryAfter: 1730,
          },
        }
      : { status: 200, ok: true, data: { ok: true, indexed: true } };
  }, {
    maxAttempts: 2,
    maxWaitSeconds: 1800,
    sleep: async ms => sleeps.push(ms),
  });

  assert.equal(result.indexed, true);
  assert.equal(calls, 2);
  assert.deepEqual(sleeps, [1_730_000]);
});

test('allows five bounded attempts when the primary reset keeps moving', async () => {
  let calls = 0;
  const sleeps = [];
  const result = await retryRateLimitedE2EAction('background-finalize-fast', async () => {
    calls++;
    return calls < 5
      ? {
          status: 429,
          ok: false,
          data: {
            error: 'Storage read failed for library_02/index.json: 403 (API rate limit exceeded)',
            retryAfter: calls === 1 ? 163 : 1,
          },
        }
      : { status: 200, ok: true, data: { ok: true, indexed: true } };
  }, {
    maxAttempts: 5,
    maxWaitSeconds: 3600,
    sleep: async ms => sleeps.push(ms),
  });
  assert.equal(result.indexed, true);
  assert.equal(calls, 5);
  assert.deepEqual(sleeps, [163_000, 1_000, 1_000, 1_000]);
});

test('does not replay a finalizer after a write/dispatch stage rate limit', async () => {
  let calls = 0;
  await assert.rejects(
    retryRateLimitedE2EAction('background-finalize-fast', async () => {
      calls++;
      return {
        status: 429,
        ok: false,
        data: { error: 'GitHub dispatch failed after commit', retryAfter: 60 },
      };
    }, { sleep: async () => {} }),
    /GitHub dispatch failed after commit/,
  );
  assert.equal(calls, 1);
});

test('honours Retry-After header when the response body omits retryAfter', async () => {
  let calls = 0;
  const sleeps = [];
  await retryRateLimitedE2EAction('get-entry', async () => {
    calls++;
    return calls === 1
      ? { status: 429, ok: false, retryAfter: '17', data: { error: 'Rate limited' } }
      : { status: 200, ok: true, data: { ok: true, entry: {} } };
  }, {
    maxAttempts: 2,
    maxWaitSeconds: 30,
    sleep: async ms => sleeps.push(ms),
  });
  assert.deepEqual(sleeps, [17_000]);
  assert.equal(calls, 2);
});

test('does not retry when GitHub reset exceeds the workflow wait budget', async () => {
  let calls = 0;
  await assert.rejects(
    retryRateLimitedE2EAction('get-entry', async () => {
      calls++;
      return {
        status: 429,
        ok: false,
        data: { error: 'API rate limit exceeded', retryAfter: 2400 },
      };
    }, {
      maxAttempts: 2,
      maxWaitSeconds: 1800,
      sleep: async () => {},
    }),
    /automatic retry budget exhausted/,
  );
  assert.equal(calls, 1);
});


test('retries a pre-commit finalizer when the initial library main-ref read is rate limited', async () => {
  let calls = 0;
  const sleeps = [];
  const result = await retryRateLimitedE2EAction('background-finalize-fast', async () => {
    calls++;
    return calls === 1
      ? {
          status: 429,
          ok: false,
          data: {
            error: 'Storage read failed for /repos/vladleopold/spine/git/refs/heads/main: 403 (API rate limit exceeded)',
            retryAfter: 687,
          },
        }
      : { status: 200, ok: true, data: { ok: true, indexed: true } };
  }, {
    maxAttempts: 2,
    maxWaitSeconds: 3600,
    sleep: async ms => sleeps.push(ms),
  });

  assert.equal(result.indexed, true);
  assert.equal(calls, 2);
  assert.deepEqual(sleeps, [687_000]);
});
