import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { verifyRunnerRegistrationSignature } from '../lib/spine-runner-bootstrap-auth.js';

function sign(secret, expires) {
  return createHmac('sha256', secret)
    .update(`spine-runner-registration:${expires}`)
    .digest('hex');
}

test('accepts a correctly signed registration request within the short validity window', () => {
  const secret = 's'.repeat(64);
  const expires = '1796000000';
  assert.equal(verifyRunnerRegistrationSignature({
    secret,
    expires,
    signature: sign(secret, expires),
    now: 1795999990,
  }), true);
});

test('rejects a signature for another secret', () => {
  const expires = '1796000000';
  assert.equal(verifyRunnerRegistrationSignature({
    secret: 's'.repeat(64),
    expires,
    signature: sign('x'.repeat(64), expires),
    now: 1795999990,
  }), false);
});

test('rejects expired or excessively long-lived requests', () => {
  const secret = 's'.repeat(64);
  const expires = '1796000000';
  const signature = sign(secret, expires);
  assert.equal(verifyRunnerRegistrationSignature({
    secret, expires, signature, now: 1796000000,
  }), false);
  assert.equal(verifyRunnerRegistrationSignature({
    secret, expires, signature, now: 1795999600,
  }), false);
});

test('rejects malformed timestamps, signatures, and short secrets', () => {
  assert.equal(verifyRunnerRegistrationSignature({
    secret: 'short',
    expires: '1796000000',
    signature: '0'.repeat(64),
    now: 1795999990,
  }), false);
  assert.equal(verifyRunnerRegistrationSignature({
    secret: 's'.repeat(64),
    expires: 'not-a-timestamp',
    signature: '0'.repeat(64),
    now: 1795999990,
  }), false);
  assert.equal(verifyRunnerRegistrationSignature({
    secret: 's'.repeat(64),
    expires: '1796000000',
    signature: 'not-hex',
    now: 1795999990,
  }), false);
});
