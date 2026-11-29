import { appendFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

export function latestVercelDeploymentStatus(commitStatus) {
  const statuses = Array.isArray(commitStatus?.statuses)
    ? commitStatus.statuses.filter((item) => item && item.context === 'Vercel')
    : [];
  statuses.sort((a, b) => {
    const dateA = Date.parse(a.updated_at || a.created_at || '') || 0;
    const dateB = Date.parse(b.updated_at || b.created_at || '') || 0;
    return dateB - dateA;
  });
  const latest = statuses[0];
  if (!latest) return { state: 'missing', targetUrl: '', description: '' };
  return {
    state: String(latest.state || 'pending').toLowerCase(),
    targetUrl: typeof latest.target_url === 'string' ? latest.target_url : '',
    description: typeof latest.description === 'string' ? latest.description : '',
  };
}

export function classifyVercelDeploymentState(state) {
  const normalized = String(state || '').toLowerCase();
  if (normalized === 'success') return 'ready';
  if (normalized === 'failure' || normalized === 'error') return 'failed';
  return 'wait';
}

const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function writeOutput(key, value) {
  const outputPath = process.env.GITHUB_OUTPUT;
  if (outputPath) await appendFile(outputPath, key + '=' + String(value).replace(/[\r\n]/g, '') + '\n');
}

async function waitForVercelGitDeployment() {
  const repository = process.env.GITHUB_REPOSITORY || '';
  const sha = process.env.DEPLOY_SHA || '';
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '';
  const timeoutSeconds = Number(process.env.VERCEL_WAIT_TIMEOUT_SECONDS || 1200);
  const intervalSeconds = Number(process.env.VERCEL_WAIT_INTERVAL_SECONDS || 15);

  if (!/^[^/]+\/[^/]+$/.test(repository)) throw new Error('GITHUB_REPOSITORY must be owner/repo');
  if (!/^[a-f0-9]{40}$/i.test(sha)) throw new Error('DEPLOY_SHA must be a full commit SHA');
  if (!token) throw new Error('The built-in GitHub Actions token is unavailable');
  if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < 30 || timeoutSeconds > 3600) {
    throw new Error('VERCEL_WAIT_TIMEOUT_SECONDS must be 30–3600');
  }
  if (!Number.isInteger(intervalSeconds) || intervalSeconds < 2 || intervalSeconds > 120) {
    throw new Error('VERCEL_WAIT_INTERVAL_SECONDS must be 2–120');
  }

  const deadline = Date.now() + timeoutSeconds * 1000;
  const endpoint = 'https://api.github.com/repos/' + repository + '/commits/' + sha + '/status';
  let lastState = 'missing';

  while (Date.now() < deadline) {
    try {
      const response = await fetch(endpoint, {
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: 'Bearer ' + token,
          'X-GitHub-Api-Version': '2022-11-28',
        },
        signal: AbortSignal.timeout(15000),
        cache: 'no-store',
      });

      if (response.status === 429 || response.status === 502 || response.status === 503 || response.status === 504) {
        console.log('GitHub status endpoint is temporarily unavailable; retrying.');
      } else if (!response.ok) {
        throw new Error('GitHub commit-status lookup returned HTTP ' + response.status);
      } else {
        const payload = await response.json();
        const status = latestVercelDeploymentStatus(payload);
        lastState = status.state;
        const action = classifyVercelDeploymentState(status.state);
        console.log('VERCEL_GIT_DEPLOYMENT_STATE=' + status.state);

        if (action === 'ready') {
          await writeOutput('vercel_status', 'success');
          await writeOutput('vercel_target_url', status.targetUrl || '');
          console.log('Vercel Git Integration reports the exact commit as deployed.');
          return;
        }

        if (action === 'failed') {
          await writeOutput('vercel_status', 'failure');
          throw new Error('Vercel Git deployment failed: ' + (status.description || status.state));
        }
      }
    } catch (error) {
      if (error instanceof Error && /^GitHub commit-status lookup returned HTTP /.test(error.message)) throw error;
      if (error instanceof Error && error.message.startsWith('Vercel Git deployment failed:')) throw error;
      console.log('Transient status lookup error; retrying without exposing credentials.');
    }

    const remaining = deadline - Date.now();
    if (remaining > 0) await sleep(Math.min(intervalSeconds * 1000, remaining));
  }

  await writeOutput('vercel_status', 'timeout');
  throw new Error('Timed out waiting for Vercel Git deployment; last state was ' + lastState);
}

const isDirectExecution = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isDirectExecution) {
  waitForVercelGitDeployment().catch((error) => {
    console.error(error instanceof Error ? error.message : 'Vercel Git deployment wait failed');
    process.exitCode = 1;
  });
}
