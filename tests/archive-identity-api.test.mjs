import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import handler from '../api/github-upload.js';
import { createGoogleSessionCookie } from '../lib/google-session-cookie.js';

const previousEnv = {
  github: process.env.GITHUB_TOKEN,
  session: process.env.SPINE_LINK_SESSION_SECRET,
  bridge: process.env.SPINE_ARCHIVE_IDENTITY_BRIDGE_SECRET,
  nodeEnv: process.env.NODE_ENV,
};
const githubToken = 'test-github-token-that-is-not-used-by-this-action';
const sessionSecret = 'spine-link-session-test-secret-with-32-characters';
const bridgeSecret = 'spine-archive-identity-bridge-test-secret-32+';
process.env.GITHUB_TOKEN = githubToken;
process.env.SPINE_LINK_SESSION_SECRET = sessionSecret;
process.env.SPINE_ARCHIVE_IDENTITY_BRIDGE_SECRET = bridgeSecret;
process.env.NODE_ENV = 'test';

const cookie = createGoogleSessionCookie({
  sub: 'spine-link-account-subject-123',
  email: 'owner@example.invalid',
  email_verified: true,
}, sessionSecret);

function responseDouble() {
  return {
    statusCode: 200,
    headers: {},
    payload: null,
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    status(value) { this.statusCode = value; return this; },
    json(value) { this.payload = value; return this; },
    send(value) { this.payload = value; return this; },
  };
}

async function invoke({
  cookieHeader = `spine_link_session=${cookie.value}`,
  origin = 'https://spine-link.vercel.app',
  contentType = 'application/json',
} = {}) {
  const response = responseDouble();
  await handler({
    method: 'POST',
    url: '/api/github-upload',
    headers: {
      host: 'spine-link.vercel.app',
      origin,
      'x-forwarded-proto': 'https',
      'x-forwarded-host': 'spine-link.vercel.app',
      'content-type': contentType,
      cookie: cookieHeader,
    },
    body: { action: 'get-archive-identity-assertion' },
  }, response);
  return response;
}

test('authenticated same-origin request receives a no-store archive identity assertion', async () => {
  const response = await invoke();
  assert.equal(response.statusCode, 200);
  assert.equal(response.headers['cache-control'], 'private, no-store, max-age=0');
  assert.equal(response.payload.ok, true);

  const [payload, signature] = response.payload.assertion.split('.');
  const expected = createHmac('sha256', bridgeSecret).update(payload).digest('base64url');
  assert.equal(signature, expected);
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  assert.equal(claims.iss, 'https://spine-link.vercel.app');
  assert.equal(claims.aud, 'spine-archive');
  assert.equal(claims.sub, 'spine-link-account-subject-123');
  assert.equal(claims.email, 'owner@example.invalid');
  assert.equal(claims.email_verified, true);
  assert.ok(claims.exp > claims.iat);
  assert.equal(response.payload.expiresAt, claims.exp * 1000);
});

test('refuses to mint assertions for cross-origin requests', async () => {
  const response = await invoke({ origin: 'https://attacker.invalid' });
  assert.equal(response.statusCode, 403);
  assert.equal(response.payload.error, 'same_origin_required');
  assert.equal(response.payload.assertion, undefined);
});

test('refuses unauthenticated assertion requests', async () => {
  const response = await invoke({ cookieHeader: '' });
  assert.equal(response.statusCode, 401);
  assert.equal(response.payload.error, 'google_session_required');
});

test('requires JSON content type before reading the account session', async () => {
  const response = await invoke({ contentType: 'text/plain' });
  assert.equal(response.statusCode, 415);
  assert.equal(response.payload.error, 'json_required');
  assert.equal(response.payload.assertion, undefined);
});

test('fails closed when the dedicated bridge secret is missing', async () => {
  delete process.env.SPINE_ARCHIVE_IDENTITY_BRIDGE_SECRET;
  try {
    const response = await invoke();
    assert.equal(response.statusCode, 503);
    assert.equal(response.payload.error, 'archive_identity_bridge_unavailable');
    assert.equal(response.payload.assertion, undefined);
  } finally {
    process.env.SPINE_ARCHIVE_IDENTITY_BRIDGE_SECRET = bridgeSecret;
  }
});

test.after(() => {
  if (previousEnv.github === undefined) delete process.env.GITHUB_TOKEN;
  else process.env.GITHUB_TOKEN = previousEnv.github;
  if (previousEnv.session === undefined) delete process.env.SPINE_LINK_SESSION_SECRET;
  else process.env.SPINE_LINK_SESSION_SECRET = previousEnv.session;
  if (previousEnv.bridge === undefined) delete process.env.SPINE_ARCHIVE_IDENTITY_BRIDGE_SECRET;
  else process.env.SPINE_ARCHIVE_IDENTITY_BRIDGE_SECRET = previousEnv.bridge;
  if (previousEnv.nodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = previousEnv.nodeEnv;
});
