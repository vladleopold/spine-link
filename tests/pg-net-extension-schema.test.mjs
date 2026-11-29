import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const migration = fs.readFileSync(
  new URL('../supabase/migrations/20261129125107_pg_net_extension_schema.sql', import.meta.url),
  'utf8',
);

test('pg_net is recreated in the non-public extensions schema', () => {
  assert.match(migration, /CREATE SCHEMA IF NOT EXISTS extensions/i);
  assert.match(migration, /DROP EXTENSION IF EXISTS pg_net\s*;/i);
  assert.match(migration, /CREATE EXTENSION pg_net WITH SCHEMA extensions\s*;/i);
});

test('pg_net migration avoids cascading deletion of dependent objects', () => {
  assert.doesNotMatch(migration, /DROP EXTENSION[^;]+CASCADE/i);
});
