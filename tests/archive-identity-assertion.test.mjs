import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createArchiveIdentityAssertion } from '../lib/archive-identity-assertion.js';

const secret = 'spine-archive-identity-bridge-test-secret-32+';
const now = 1_800_000_000_000;
const profile = {
  sub: 'stable-google-subject-123456',
  email: 'OWNER@EXAMPLE.COM',
  email_verified: true,
};

function readClaims(assertion) {
  const [payload, signature, extra] = String(assertion || '').split('.');
  assert.ok(payload && signature && !extra, 'assertion must have exactly two segments');
  assert.match(payload, /^[A-Za-z0-9_-]+$/);
  assert.match(signature, /^[A-Za-z0-9_-]+$/);
  const expected = createHmac('sha256', secret).update(payload).digest('base64url');
  assert.equal(signature, expected, 'assertion signature must bind the encoded claims');
  return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
}

test('issues a short-lived assertion compatible with the archive verifier contract', () => {
  const result = createArchiveIdentityAssertion({ profile, secret, now: () => now });
  const claims = readClaims(result.assertion);
  const issuedAt = Math.floor(now / 1000);

  assert.equal(claims.v, 1);
  assert.equal(claims.iss, 'https://spine-link.vercel.app');
  assert.equal(claims.aud, 'spine-archive');
  assert.equal(claims.sub, profile.sub);
  assert.equal(claims.email, 'owner@example.com');
  assert.equal(claims.email_verified, true);
  assert.equal(claims.iat, issuedAt);
  assert.equal(claims.exp, issuedAt + 180);
  assert.match(claims.jti, /^[0-9a-f-]{36}$/i);
  assert.equal(result.expiresAt, (issuedAt + 180) * 1000);
});

test('does not use email as the stable account identity', () => {
  const first = createArchiveIdentityAssertion({ profile, secret, now: () => now });
  const second = createArchiveIdentityAssertion({
    profile: { ...profile, email: 'new-address@example.com' },
    secret,
    now: () => now,
  });
  assert.equal(readClaims(first.assertion).sub, readClaims(second.assertion).sub);
  assert.equal(readClaims(second.assertion).email, 'new-address@example.com');
});

test('rejects an unverified or incomplete Google identity', () => {
  assert.throws(() => createArchiveIdentityAssertion({
    profile: { ...profile, email_verified: false }, secret, now: () => now,
  }), /verified Google identity/);
  assert.throws(() => createArchiveIdentityAssertion({
    profile: { ...profile, sub: '' }, secret, now: () => now,
  }), /subject/);
  assert.throws(() => createArchiveIdentityAssertion({
    profile: { ...profile, email: '' }, secret, now: () => now,
  }), /email/);
  assert.throws(() => createArchiveIdentityAssertion({
    profile: { ...profile, sub: 'bad' + String.fromCharCode(10) + 'subject' }, secret, now: () => now,
  }), /subject/);
  assert.throws(() => createArchiveIdentityAssertion({
    profile: { ...profile, email: 'bad' + String.fromCharCode(10) + 'email@example.com' }, secret, now: () => now,
  }), /email/);
});

test('rejects weak secrets and unsafe assertion lifetimes', () => {
  assert.throws(() => createArchiveIdentityAssertion({ profile, secret: 'short', now: () => now }), /32 characters/);
  assert.throws(() => createArchiveIdentityAssertion({ profile, secret, now: () => now, ttlSeconds: 29 }), /30 and 300/);
  assert.throws(() => createArchiveIdentityAssertion({ profile, secret, now: () => now, ttlSeconds: 301 }), /30 and 300/);
});

test('rejects invalid clock values instead of issuing malformed timestamps', () => {
  assert.throws(() => createArchiveIdentityAssertion({ profile, secret, now: () => Number.NaN }), /clock/);
});
