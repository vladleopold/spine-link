import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createGoogleSessionCookie } from '../lib/google-session-cookie.js';
import { createArchiveIdentityAssertionFromCookie } from '../lib/archive-identity-assertion.js';

const sessionSecret = 'spine-link-session-test-secret-with-entropy';
const bridgeSecret = 'archive-bridge-test-secret-with-entropy';
const now = 1_800_000_000_000;
const origin = 'https://spine-link.vercel.app';

function cookieHeader(profile = {
  sub: 'google-subject-123',
  email: 'owner@example.test',
  email_verified: true,
}, options = {}) {
  const cookie = createGoogleSessionCookie(profile, sessionSecret, {
    now,
    maxAgeSeconds: 3600,
    ...options,
  });
  return 'other=value; spine_link_session=' + cookie.value;
}

function rawCookie(profile) {
  const payload = Buffer.from(JSON.stringify({
    ...profile,
    iat: now,
    exp: now + 3600_000,
  })).toString('base64url');
  const signature = createHmac('sha256', sessionSecret).update(payload).digest('base64url');
  return 'spine_link_session=' + payload + '.' + signature;
}

function issue(options = {}) {
  return createArchiveIdentityAssertionFromCookie({
    cookieHeader: cookieHeader(),
    sessionSecret,
    bridgeSecret,
    originHeader: origin,
    expectedOrigin: origin,
    now,
    ...options,
  });
}

function decode(assertion) {
  const [payload, signature] = String(assertion || '').split('.');
  assert.ok(payload);
  assert.ok(signature);
  return {
    claims: JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')),
    signature,
    payload,
  };
}

test('issues a signed spine-archive assertion from the verified HttpOnly Google session', () => {
  const result = issue();
  const { claims, signature, payload } = decode(result.assertion);
  const expectedSignature = createHmac('sha256', bridgeSecret).update(payload).digest('base64url');

  assert.equal(signature, expectedSignature);
  assert.equal(claims.v, 1);
  assert.equal(claims.iss, 'https://spine-link.vercel.app');
  assert.equal(claims.aud, 'spine-archive');
  assert.equal(claims.sub, 'google-subject-123');
  assert.equal(claims.email, 'owner@example.test');
  assert.equal(claims.email_verified, true);
  assert.equal(claims.iat, Math.floor(now / 1000));
  assert.equal(claims.exp - claims.iat, 180);
  assert.match(claims.jti, /^[a-f0-9]{32}$/);
  assert.equal(result.expiresAt, claims.exp * 1000);
  assert.equal(result.expiresIn, 180);
});

test('rejects a missing, expired, or tampered browser session', () => {
  assert.throws(
    () => issue({ cookieHeader: '' }),
    error => error.statusCode === 401 && error.code === 'ACCOUNT_SESSION_REQUIRED',
  );

  const expired = createGoogleSessionCookie({
    sub: 'google-subject-123',
    email: 'owner@example.test',
    email_verified: true,
  }, sessionSecret, { now: now - 7200_000, maxAgeSeconds: 60 });

  assert.throws(
    () => issue({ cookieHeader: 'spine_link_session=' + expired.value }),
    error => error.statusCode === 401,
  );

  const valid = cookieHeader();
  assert.throws(
    () => issue({ cookieHeader: valid.replace(/.$/, 'x') }),
    error => error.statusCode === 401,
  );
});

test('rejects cross-origin requests before issuing an assertion', () => {
  assert.throws(
    () => issue({ originHeader: 'https://attacker.example' }),
    error => error.statusCode === 403 && error.code === 'ORIGIN_FORBIDDEN',
  );
  assert.throws(
    () => issue({ originHeader: '' }),
    error => error.statusCode === 403,
  );
});

test('fails closed when the dedicated bridge secret is missing or too short', () => {
  for (const secret of ['', 'short']) {
    assert.throws(
      () => issue({ bridgeSecret: secret }),
      error => error.statusCode === 503 && error.code === 'IDENTITY_BRIDGE_UNAVAILABLE',
    );
  }
});

test('does not mint an assertion from malformed or unverified session claims', () => {
  for (const profile of [
    { sub: 'subject\\nforged', email: 'owner@example.test', email_verified: true },
    { sub: 's'.repeat(256), email: 'owner@example.test', email_verified: true },
    { sub: 'google-subject-123', email: 'e'.repeat(321), email_verified: true },
    { sub: 'google-subject-123', email: 'owner@example.test', email_verified: false },
  ]) {
    assert.throws(
      () => issue({ cookieHeader: rawCookie(profile) }),
      error => error.statusCode === 401,
    );
  }
});

test('assertion lifetime is bounded by the archive verifier contract', () => {
  assert.throws(
    () => issue({ lifetimeSeconds: 301 }),
    error => error.statusCode === 503,
  );
});
