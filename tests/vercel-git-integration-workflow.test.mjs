import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const workflow = fs.readFileSync(new URL('../.github/workflows/vercel-deploy-and-alias.yml', import.meta.url), 'utf8');

test('production deployment is supplied by Vercel Git Integration, not stored Vercel CLI credentials', () => {
  assert.match(workflow, /node scripts\/vercel-git-deployment-status\.mjs/);
  assert.match(workflow, /GH_TOKEN:\s*\$\{\{\s*github\.token\s*\}\}/);
  assert.doesNotMatch(workflow, /secrets\.VERCEL_TOKEN|secrets\.VERCEL_SCOPE|\bVERCEL_TOKEN\b|\bVERCEL_SCOPE\b/);
  assert.doesNotMatch(workflow, /\bvercel\s+(?:deploy|alias|promote)\b/);
});

test('production smoke checks run only after the exact commit receives a successful Vercel status', () => {
  const waitIndex = workflow.indexOf('Wait for Vercel Git Integration deployment');
  const archiveIndex = workflow.indexOf('Verify poster-first archive on production');
  const apiIndex = workflow.indexOf('Verify agent API route after publishing');
  const recordIndex = workflow.indexOf('Record verified production deployment on commit');
  assert.ok(waitIndex >= 0 && archiveIndex > waitIndex && apiIndex > waitIndex && recordIndex > apiIndex);
  assert.match(workflow, /DEPLOY_SHA:\s*\$\{\{\s*github\.event\.workflow_run\.head_sha\s*\|\|\s*github\.sha\s*\}\}/);
  assert.match(workflow, /https:\/\/spine-link\.vercel\.app/);
});

test('workflow does not request a personal token to assign the canonical production alias', () => {
  assert.match(workflow, /spine-link\.vercel\.app/);
  assert.match(workflow, /context=.?vercel\/production/);
});
