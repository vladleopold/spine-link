import test from 'node:test';
import assert from 'node:assert/strict';
import {
  accountIdentityBridgeHandler,
  createAccountIdentityAssertionFromCookie,
} from '../lib/account-identity-bridge.js';
import { createGoogleSessionCookie } from '../lib/google-session-cookie.js';

const sessionSecret = 'test-session-secret-with-enough-entropy';
const bridgeSecret = 'test-account-identity-bridge-secret-32';
const profile = { sub: 'google-subject-123', email: 'Owner@Example.com', email_verified: true };
const now = 1_800_000_000_000;

function issue(overrides = {}) {
  const cookie = createGoogleSessionCookie(profile, sessionSecret, { now, maxAgeSeconds: 3600 });
  return createAccountIdentityAssertionFromCookie({
    cookieHeader: 'spine_link_session=' + cookie.value,
    sessionSecret,
    bridgeSecret,
    origin: 'https://spine-link.vercel.app',
    now,
    ...overrides,
  });
}

function decodeClaims(token) {
  return JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf8'));
}

function responseRecorder() {
  return {
    headers: {},
    statusCode: 0,
    payload: null,
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.payload = payload;
      return this;
    },
  };
}

async function invokeHandler({
  method = 'POST',
  origin = 'https://spine-link.vercel.app',
  cookieHeader,
  bridgeSecretValue = bridgeSecret,
} = {}) {
  const previous = {
    sessionSecret: process.env.SPINE_LINK_SESSION_SECRET,
    bridgeSecret: process.env.ACCOUNT_IDENTITY_BRIDGE_SECRET,
  };
  process.env.SPINE_LINK_SESSION_SECRET = sessionSecret;
  if (bridgeSecretValue === undefined || bridgeSecretValue === null) {
    delete process.env.ACCOUNT_IDENTITY_BRIDGE_SECRET;
  } else {
    process.env.ACCOUNT_IDENTITY_BRIDGE_SECRET = bridgeSecretValue;
  }

  const response = responseRecorder();
  try {
    await accountIdentityBridgeHandler({
      method,
      headers: {
        origin,
        cookie: cookieHeader || '',
      },
    }, response);
    return response;
  } finally {
    if (previous.sessionSecret === undefined) delete process.env.SPINE_LINK_SESSION_SECRET;
    else process.env.SPINE_LINK_SESSION_SECRET = previous.sessionSecret;
    if (previous.bridgeSecret === undefined) delete process.env.ACCOUNT_IDENTITY_BRIDGE_SECRET;
    else process.env.ACCOUNT_IDENTITY_BRIDGE_SECRET = previous.bridgeSecret;
  }
}

test('issues a short-lived assertion from the verified HttpOnly Google session', () => {
  const result = issue();
  const claims = decodeClaims(result.token);
  assert.equal(result.expiresIn, 300);
  assert.equal(claims.v, 1);
  assert.equal(claims.iss, 'https://spine-link.vercel.app');
  assert.equal(claims.aud, 'spine-archive');
  assert.equal(claims.sub, profile.sub);
  assert.equal(claims.email, profile.email.toLowerCase());
  assert.equal(claims.email_verified, true);
  assert.equal(claims.iat, now / 1000);
  assert.equal(claims.exp - claims.iat, 300);
  assert.match(claims.jti, /^[a-f0-9]{32}$/);
});

test('rejects missing, malformed, tampered, and expired Google session cookies', () => {
  const cookie = createGoogleSessionCookie(profile, sessionSecret, { now, maxAgeSeconds: 60 });
  for (const cookieHeader of ['', 'spine_link_session=broken', 'spine_link_session=' + cookie.value.slice(0, -3) + 'bad']) {
    assert.throws(() => issue({ cookieHeader }), /Verified Google session/);
  }
  assert.throws(() => issue({
    cookieHeader: 'spine_link_session=' + cookie.value,
    now: now + 60_001,
  }), /Verified Google session/);
});

test('does not accept caller-provided subject or email claims', () => {
  const result = issue({
    body: { sub: 'attacker-sub', email: 'attacker@example.com', email_verified: true },
  });
  const claims = decodeClaims(result.token);
  assert.equal(claims.sub, profile.sub);
  assert.equal(claims.email, profile.email.toLowerCase());
});

test('rejects cross-origin requests', () => {
  assert.throws(() => issue({ origin: 'https://evil.example' }), /Same-origin/);
  assert.throws(() => issue({ origin: '' }), /Same-origin/);
});

test('fails closed when the dedicated bridge secret is missing or too short', () => {
  assert.throws(() => issue({ bridgeSecret: '' }), /ACCOUNT_IDENTITY_BRIDGE_SECRET/);
  assert.throws(() => issue({ bridgeSecret: 'short' }), /ACCOUNT_IDENTITY_BRIDGE_SECRET/);
});

test('rejects invalid expected origins rather than signing an ambiguous issuer', () => {
  assert.throws(() => issue({ expectedOrigin: 'not a URL' }));
});

test('issues distinct assertion identifiers for separate requests', () => {
  const first = decodeClaims(issue().token);
  const second = decodeClaims(issue().token);
  assert.notEqual(first.jti, second.jti);
});

test('HTTP endpoint only accepts POST', async () => {
  const response = await invokeHandler({ method: 'GET' });
  assert.equal(response.statusCode, 405);
  assert.equal(response.headers.allow, 'POST');
  assert.deepEqual(response.payload, { error: 'Method not allowed' });
});

test('HTTP endpoint returns a no-store assertion for a verified same-origin session', async () => {
  const cookie = createGoogleSessionCookie(profile, sessionSecret, { maxAgeSeconds: 3600 });
  const response = await invokeHandler({ cookieHeader: 'spine_link_session=' + cookie.value });
  assert.equal(response.statusCode, 200);
  assert.equal(response.headers['cache-control'], 'no-store, max-age=0');
  assert.equal(response.headers.pragma, 'no-cache');
  assert.equal(response.payload.tokenType, 'Bearer');
  assert.equal(response.payload.expiresIn, 300);
  const claims = decodeClaims(response.payload.token);
  assert.equal(claims.sub, profile.sub);
  assert.equal(claims.email, profile.email.toLowerCase());
});

test('HTTP endpoint fails closed with 503 when its bridge secret is not configured', async () => {
  const cookie = createGoogleSessionCookie(profile, sessionSecret, { maxAgeSeconds: 3600 });
  const response = await invokeHandler({
    cookieHeader: 'spine_link_session=' + cookie.value,
    bridgeSecretValue: '',
  });
  assert.equal(response.statusCode, 503);
  assert.deepEqual(response.payload, { error: 'Identity bridge is not configured' });
});
