import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchWithTimeout } from '../lib/fetch-timeout.js';

test('fetchWithTimeout aborts a request that exceeds its deadline', async () => {
  let receivedSignal;
  const fetchImpl = (_input, init) => new Promise((_resolve, reject) => {
    receivedSignal = init.signal;
    init.signal.addEventListener('abort', () => {
      const error = new Error('aborted');
      error.name = 'AbortError';
      reject(error);
    }, { once: true });
  });

  await assert.rejects(
    fetchWithTimeout('/api/github-upload', {}, 5, fetchImpl),
    /timed out after 5 ms/i,
  );
  assert.equal(receivedSignal.aborted, true);
});

test('fetchWithTimeout clears its deadline after a successful response', async () => {
  const response = { ok: true, status: 200 };
  const result = await fetchWithTimeout('/assets/file.png', {}, 100, async () => response);
  assert.equal(result, response);
});

test('fetchWithTimeout preserves ordinary network errors', async () => {
  await assert.rejects(
    fetchWithTimeout('/assets/file.png', {}, 100, async () => { throw new Error('offline'); }),
    /offline/,
  );
});
