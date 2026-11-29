import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyVercelDeploymentState, latestVercelDeploymentStatus } from '../scripts/vercel-git-deployment-status.mjs';

test('waits when Vercel Git integration has not reported a deployment yet', () => {
  const status = latestVercelDeploymentStatus({ statuses: [] });
  assert.equal(status.state, 'missing');
  assert.equal(classifyVercelDeploymentState(status.state), 'wait');
});

test('ignores unrelated commit statuses and reads the Vercel deployment state', () => {
  const status = latestVercelDeploymentStatus({
    statuses: [
      { context: 'Node regression and build', state: 'success', updated_at: '2026-11-29T10:00:00Z' },
      { context: 'Vercel', state: 'pending', target_url: 'https://vercel.com/team/project/deployment', updated_at: '2026-11-29T10:01:00Z' },
    ],
  });
  assert.equal(status.state, 'pending');
  assert.equal(status.targetUrl, 'https://vercel.com/team/project/deployment');
  assert.equal(classifyVercelDeploymentState(status.state), 'wait');
});

test('treats the newest Vercel status as authoritative', () => {
  const status = latestVercelDeploymentStatus({
    statuses: [
      { context: 'Vercel', state: 'pending', updated_at: '2026-11-29T10:00:00Z' },
      { context: 'Vercel', state: 'success', updated_at: '2026-11-29T10:02:00Z' },
    ],
  });
  assert.equal(status.state, 'success');
  assert.equal(classifyVercelDeploymentState(status.state), 'ready');
});

test('fails closed when Vercel reports a failed or errored production deployment', () => {
  for (const state of ['failure', 'error']) {
    assert.equal(classifyVercelDeploymentState(state), 'failed');
  }
});

test('uses the latest failure instead of an older success', () => {
  const status = latestVercelDeploymentStatus({
    statuses: [
      { context: 'Vercel', state: 'success', updated_at: '2026-11-29T10:00:00Z' },
      { context: 'Vercel', state: 'failure', updated_at: '2026-11-29T10:03:00Z', description: 'Build failed' },
    ],
  });
  assert.equal(status.state, 'failure');
  assert.equal(status.description, 'Build failed');
  assert.equal(classifyVercelDeploymentState(status.state), 'failed');
});
