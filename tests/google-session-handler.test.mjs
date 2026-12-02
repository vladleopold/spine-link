import test from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/github-upload.js';

const previousFetch = globalThis.fetch;
const previousEnv = {
  GITHUB_TOKEN: process.env.GITHUB_TOKEN,
  GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
  SPINE_LINK_SESSION_SECRET: process.env.SPINE_LINK_SESSION_SECRET,
  NODE_ENV: process.env.NODE_ENV,
};

process.env.GITHUB_TOKEN = 'github-test-token-with-enough-length-to-enable-handler';
process.env.GOOGLE_CLIENT_ID = 'spine-link-test-client-id';
process.env.SPINE_LINK_SESSION_SECRET = 'dedicated-spine-link-session-secret-for-tests';
process.env.NODE_ENV = 'test';

function makeResponse() {
  return {
    statusCode: 200,
    headers: {},
    payload: null,
    setHeader(name, value) {
      this.headers[String(name).toLowerCase()] = value;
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

function makeRequest(body, cookie = '') {
  return {
    method: 'POST',
    url: '/api/github-upload',
    query: {},
    headers: {
      host: 'spine-link.test',
      'x-forwarded-host': 'spine-link.test',
      'x-forwarded-proto': 'https',
      ...(cookie ? { cookie } : {}),
    },
    body,
  };
}

test('API handler restores a signed HttpOnly session across requests without contacting Google again', async () => {
  const fetchCalls = [];
  globalThis.fetch = async (url) => {
    fetchCalls.push(String(url));
    assert.match(String(url), /oauth2\.googleapis\.com\/tokeninfo\?id_token=/);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        aud: 'spine-link-test-client-id',
        sub: 'google-subject-123',
        email: 'owner@example.com',
        email_verified: true,
      }),
    };
  };

  try {
    // First request represents the successful Google sign-in. The real API
    // handler verifies the token and signs its own session cookie.
    const signInResponse = makeResponse();
    await handler(makeRequest({ action: 'get-session', googleIdToken: 'verified-test-google-id-token' }), signInResponse);

    assert.equal(signInResponse.statusCode, 200);
    assert.equal(signInResponse.payload.authenticated, true);
    assert.deepEqual(signInResponse.payload.user, {
      sub: 'google-subject-123',
      email: 'owner@example.com',
    });

    const issuedCookie = signInResponse.headers['set-cookie'];
    assert.equal(typeof issuedCookie, 'string', 'The API must issue a session cookie after verified Google sign-in');
    assert.match(issuedCookie, /HttpOnly/);
    assert.match(issuedCookie, /Secure/);
    assert.match(issuedCookie, /SameSite=Lax/);
    assert.match(issuedCookie, /Path=\//);

    // A fresh request carries only the browser's HttpOnly cookie. No Google
    // access token or ID token is sent; the actual API verifier must restore
    // the same identity from the HMAC-signed cookie.
    const cookiePair = issuedCookie.split(';', 1)[0];
    const restoredResponse = makeResponse();
    await handler(makeRequest({ action: 'get-session' }, cookiePair), restoredResponse);

    assert.equal(restoredResponse.statusCode, 200);
    assert.equal(restoredResponse.payload.authenticated, true);
    assert.deepEqual(restoredResponse.payload.user, signInResponse.payload.user);
    assert.equal(fetchCalls.length, 1, 'Restoring the cookie must not call Google tokeninfo again');

    // A modified signature must not authenticate and must not mint a new
    // cookie, even when its payload still contains a plausible Google user.
    const [cookieName, cookieValue] = cookiePair.split('=');
    const [payload, signature] = cookieValue.split('.');
    const alteredSignature = (signature[0] === 'A' ? 'B' : 'A') + signature.slice(1);
    const tamperedResponse = makeResponse();
    await handler(
      makeRequest({ action: 'get-session' }, cookieName + '=' + payload + '.' + alteredSignature),
      tamperedResponse,
    );

    assert.equal(tamperedResponse.statusCode, 200);
    assert.equal(tamperedResponse.payload.authenticated, false);
    assert.equal(tamperedResponse.payload.user, null);
    assert.equal(tamperedResponse.headers['set-cookie'], undefined);
    assert.equal(fetchCalls.length, 1, 'A tampered cookie must be rejected locally without a Google lookup');
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test('sign-out clears the HttpOnly session cookie even when GitHub storage is unavailable', async () => {
  const savedToken = process.env.GITHUB_TOKEN;
  delete process.env.GITHUB_TOKEN;
  try {
    const response = makeResponse();
    await handler(makeRequest({ action: 'sign-out' }), response);
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.payload, { ok: true, signedOut: true });
    assert.match(response.headers['set-cookie'], /^spine_link_session=;/);
    assert.match(response.headers['set-cookie'], /Max-Age=0/);
    assert.match(response.headers['set-cookie'], /HttpOnly/);
    assert.match(response.headers['set-cookie'], /SameSite=Lax/);
  } finally {
    if (savedToken === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = savedToken;
  }
});

test.after(() => {
  for (const [key, value] of Object.entries(previousEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});
