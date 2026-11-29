import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createSpineRunnerRegistrationHandler } from '../lib/spine-runner-registration.js';

function signedQuery(secret) {
  const expires = String(Math.floor(Date.now() / 1000) + 60);
  const signature = createHmac('sha256', secret)
    .update(`spine-runner-registration:${expires}`)
    .digest('hex');
  return { expires, signature };
}

function responseRecorder() {
  return {
    headers: {},
    statusCode: 200,
    body: null,
    setHeader(key, value) { this.headers[key] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    end() { return this; },
  };
}

test('returns a short-lived registration token only after signed authorization', async () => {
  const secret = 'b'.repeat(64);
  const calls = [];
  const handler = createSpineRunnerRegistrationHandler({
    env: { GITHUB_TOKEN: 'test-github-token', SPINE_RUNNER_BOOTSTRAP_KEY: secret },
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return {
        ok: true,
        status: 201,
        json: async () => ({ token: 'temporary-runner-token', expires_at: '2026-11-29T16:00:00Z' }),
      };
    },
  });

  const res = responseRecorder();
  await handler({ method: 'GET', query: signedQuery(secret) }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['Cache-Control'], 'no-store, private, max-age=0');
  assert.equal(res.body.registrationToken, 'temporary-runner-token');
  assert.equal(res.body.repo, 'vladleopold/3Spine-core');
  assert.deepEqual(res.body.runnerLabels, ['self-hosted', 'linux', 'x64', 'spine-licensed']);
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /repos\/vladleopold\/3Spine-core\/actions\/runners\/registration-token$/);
  assert.equal(calls[0].options.method, 'POST');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer test-github-token');
});

test('does not call GitHub for an unsigned bootstrap request', async () => {
  let called = false;
  const handler = createSpineRunnerRegistrationHandler({
    env: { GITHUB_TOKEN: 'test-github-token', SPINE_RUNNER_BOOTSTRAP_KEY: 'b'.repeat(64) },
    fetchImpl: async () => { called = true; throw new Error('unexpected request'); },
  });
  const res = responseRecorder();
  await handler({
    method: 'GET',
    query: { expires: String(Math.floor(Date.now() / 1000) + 60), signature: '0'.repeat(64) },
  }, res);
  assert.equal(res.statusCode, 404);
  assert.equal(called, false);
});

test('refuses methods other than GET', async () => {
  const handler = createSpineRunnerRegistrationHandler({
    env: { GITHUB_TOKEN: 'test-github-token', SPINE_RUNNER_BOOTSTRAP_KEY: 'b'.repeat(64) },
    fetchImpl: async () => { throw new Error('unexpected request'); },
  });
  const res = responseRecorder();
  await handler({ method: 'POST', query: {} }, res);
  assert.equal(res.statusCode, 405);
  assert.equal(res.headers.Allow, 'GET');
});
