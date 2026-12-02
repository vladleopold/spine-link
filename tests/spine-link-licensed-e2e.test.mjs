import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const workflow = fs.readFileSync('.github/workflows/spine-link-licensed-e2e.yml', 'utf8');
const script = fs.readFileSync('scripts/spine-link-full-cloud-e2e.mjs', 'utf8');

const uploadApi = fs.readFileSync('api/github-upload.js', 'utf8');

test('licensed project exports can target the repository that owns the protected Editor credentials', () => {
  const start = uploadApi.indexOf('async function dispatchSpineProjectExport');
  const end = uploadApi.indexOf('\nasync function dispatchSpineExportWebm', start);
  assert.ok(start >= 0 && end > start, 'licensed project dispatch helper must exist');
  const dispatch = uploadApi.slice(start, end);
  assert.match(dispatch, /SPINE_LICENSED_EXPORT_REPO/);
  assert.match(dispatch, /dispatchOwner/);
  assert.match(dispatch, /dispatchRepo/);
  assert.match(dispatch, /event_type:\s*'spine-project-export'/);
});

test('licensed production E2E is scheduled and manually dispatchable, never PR-triggered', () => {
  assert.match(workflow, /^on:\n  workflow_dispatch:/m);
  assert.match(workflow, /schedule:\n\s+- cron:/);
  assert.doesNotMatch(workflow, /^  pull_request:/m);
  assert.match(workflow, /^  push:\n    branches: \[main\]\n    paths:/m);
  assert.match(workflow, /api\/github-upload\.js/);
  assert.match(workflow, /api\/github-preview\.js/);
  assert.match(workflow, /src\/\*\*/);
  assert.match(workflow, /package-lock\.json/);
});

test('licensed E2E isolates concurrent production runs and cleans each temporary upload', () => {
  assert.match(workflow, /permissions:\n  contents: read/);
  assert.ok(workflow.includes('group: spine-link-licensed-cloud-e2e' + String.fromCharCode(10)));
  assert.ok(!workflow.includes('group: spine-link-licensed-cloud-e2e-${{ github.run_id }}'));
  assert.match(workflow, /cancel-in-progress: false/);
  assert.match(script, /const id='licensed-e2e-'/);
  assert.match(script, /delete-entry/);
  assert.match(script, /finally\s*\{/);
});

test('workflow stages the authentic licensed Spine 4.3 fixture and installs Chromium', () => {
  assert.match(workflow, /EsotericSoftware\/spine-runtimes\.git/);
  assert.match(workflow, /--branch 4\.3/);
  assert.match(workflow, /spineboy-ess\.spine/);
  assert.match(workflow, /license\.txt/);
  assert.match(workflow, /playwright install --with-deps chromium/);
});

test('workflow executes the real production E2E and retains diagnostics on failure', () => {
  assert.match(workflow, /node scripts\/spine-link-full-cloud-e2e\.mjs/);
  assert.match(workflow, /tee artifacts\/spine-link-licensed-e2e\.log/);
  assert.match(workflow, /if: always\(\)/);
  assert.match(workflow, /actions\/upload-artifact@v4/);
  assert.match(workflow, /name: spine-link-licensed-e2e-\$\{\{ github\.run_id \}\}/);
  assert.doesNotMatch(workflow, /\\\$\{\{/);
  assert.match(workflow, /Trigger: \$\{\{ github\.event_name \}\}/);
  assert.match(workflow, /GITHUB_STEP_SUMMARY/);
});

test('licensed E2E honors primary GitHub rate-limit resets within its workflow budget', () => {
  assert.match(script, /maxAttempts: 5/);
  assert.match(script, /maxWaitSeconds: 3600/);
  assert.match(workflow, /timeout-minutes: 90/);
  assert.match(script, /waiting .*s for reset before retrying/);
});

test('licensed E2E reports executor failure without waiting for conversion timeout', () => {
  assert.match(script, /const base = 'https:\/\/api\.github\.com\/repos\/vladleopold\/spine'/);
  assert.match(script, /'\/actions\/runs\?branch=main&event=repository_dispatch/);
  assert.match(script, /run\.name === 'Spine-Link project export code validation'/);
  assert.match(script, /Run licensed Spine Editor on public Ubuntu 24\.04/);
  assert.match(script, /executor.*failed|failed.*executor/i);
});

test('licensed E2E resolves the active collection once before staging every project file', () => {
  assert.ok(script.indexOf("call('get-active-library'") < script.indexOf('stageAll(input)'));
  assert.match(script, /settings\.basePath=basePath/);
  assert.match(script, /uploadPath:collection/);
  assert.match(script, /path:collection\+'\/'\+file\.name/);
});

test('E2E uses the production upload API and awaits the licensed export result', () => {
  assert.match(script, /https:\/\/spine-link\.vercel\.app/);
  assert.match(script, /stage-blob/);
  assert.match(script, /background-finalize-fast/);
  assert.match(script, /finalized\.dispatch\?\.status,'dispatched'/);
  assert.match(script, /get-entry/);
  assert.match(script, /conversionStatus,'ready'/);
  assert.match(script, /status==='failed'/);
  assert.match(script, /status==='needs-editor'/);
});

test('E2E proves live browser playback and cleans up the temporary production entry', () => {
  assert.match(script, /import\('playwright'\)/);
  assert.match(script, /#player canvas/);
  assert.match(script, /Chromium Spine canvas did not change frames/);
  assert.match(script, /finally\s*\{/);
  assert.match(script, /delete-entry/);
  assert.match(script, /update-entry-visibility/);
});
