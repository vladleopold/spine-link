import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('hourly public WebM audit dispatches the production browser proof on main', () => {
  const workflow = readFileSync(new URL('../.github/workflows/schedule-public-webm-audit.yml', import.meta.url), 'utf8');
  assert.match(workflow, /cron:\s*'47 \* \* \* \*'/);
  assert.match(workflow, /actions:\s*write/);
  assert.match(workflow, /gh workflow run archive-live-speed\.yml --repo "\$GITHUB_REPOSITORY" --ref main/);
  assert.doesNotMatch(workflow, /gh workflow run archive-live-speed\.yml --ref main\s*$/m);
});
