import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../supabase/functions/notification-enqueue/index.ts', import.meta.url), 'utf8');

test('notification enqueue edge function authenticates the repository owner server token', () => {
  assert.match(source, /request\.headers\.get\('authorization'\)/);
  assert.match(source, /githubRequest\('\/user', githubToken\)/);
  assert.match(source, /user\?\.login !== 'vladleopold'/);
  assert.match(source, /repository\?\.permissions\?\.push !== true/);
});

test('notification enqueue accepts only a validated files-ready commit and index receipt', () => {
  assert.match(source, /SHA40\.test\(commitSha\)/);
  assert.match(source, /SHA40\.test\(indexSha\)/);
  assert.match(source, /p_event_type:\s*'files_ready'/);
  assert.match(source, /p_commit_receipt:\s*\{\s*commit_sha:\s*commitSha,\s*index_sha:\s*indexSha/s);
});

test('service-role credentials are read only inside the Edge Function', () => {
  assert.match(source, /Deno\.env\.get\('SUPABASE_SERVICE_ROLE_KEY'\)/);
  assert.match(source, /Deno\.env\.get\('SUPABASE_SECRET_KEYS'\)/);
  assert.doesNotMatch(source, /SUPABASE_SERVICE_ROLE_KEY\s*:/);
});

test('modern Supabase secret keys use apikey only while legacy JWTs keep Bearer fallback', () => {
  assert.match(source, /const current = String\(keys\.default \|\| ''\)\.trim\(\)/);
  assert.match(source, /database = \{ url: supabaseUrl, key: current, legacyJwt: false \}/);
  assert.match(source, /database = \{ url: supabaseUrl, key: legacy, legacyJwt: true \}/);
  assert.match(source, /if \(database\.legacyJwt\) headers\.Authorization = "Bearer " \+ database\.key/);
  assert.doesNotMatch(source, /Authorization:\s*'Bearer '\s*\+\s*serviceKey/);
});
