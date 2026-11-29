import { verifyRunnerRegistrationSignature } from './spine-runner-bootstrap-auth.js';

const OWNER = 'vladleopold';
const REPOSITORY = '3Spine-core';

function queryValue(value) {
  return typeof value === 'string'
    ? value
    : Array.isArray(value) && typeof value[0] === 'string'
      ? value[0]
      : '';
}

export function createSpineRunnerRegistrationHandler({
  env = process.env,
  fetchImpl = globalThis.fetch,
} = {}) {
  return async function spineRunnerRegistrationHandler(request, response) {
    response.setHeader('Cache-Control', 'no-store, private, max-age=0');
    response.setHeader('Pragma', 'no-cache');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('X-Content-Type-Options', 'nosniff');

    if (request.method !== 'GET') {
      response.setHeader('Allow', 'GET');
      return response.status(405).json({ error: 'Method not allowed' });
    }

    const secret = String(env.SPINE_RUNNER_BOOTSTRAP_KEY || '');
    const expires = queryValue(request.query?.expires);
    const signature = queryValue(request.query?.signature);
    if (!verifyRunnerRegistrationSignature({ secret, expires, signature })) {
      return response.status(404).json({ error: 'Not found' });
    }

    const githubToken = String(env.GITHUB_TOKEN || '');
    if (!githubToken) {
      return response.status(503).json({ error: 'Runner registration is unavailable' });
    }

    try {
      const githubResponse = await fetchImpl(
        `https://api.github.com/repos/${OWNER}/${REPOSITORY}/actions/runners/registration-token`,
        {
          method: 'POST',
          headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${githubToken}`,
            'X-GitHub-Api-Version': '2022-11-28',
            'Content-Type': 'application/json',
          },
        },
      );
      const payload = await githubResponse.json().catch(() => null);

      if (!githubResponse.ok || typeof payload?.token !== 'string' || !payload.token) {
        return response.status(502).json({
          error: 'GitHub refused temporary runner registration',
          githubStatus: githubResponse.status,
          message: String(payload?.message || 'No registration token returned').slice(0, 240),
        });
      }

      return response.status(200).json({
        registrationToken: payload.token,
        expiresAt: String(payload.expires_at || ''),
        repo: `${OWNER}/${REPOSITORY}`,
        runnerLabels: ['self-hosted', 'linux', 'x64', 'spine-licensed'],
      });
    } catch {
      return response.status(502).json({ error: 'Unable to contact GitHub runner registration API' });
    }
  };
}
