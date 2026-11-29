import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const migration = fs.readFileSync(new URL('../supabase/migrations/20261129110108_notification_service_role_policies.sql', import.meta.url), 'utf8');

test('notification tables have explicit server-only policies and no browser-role policies', () => {
  for (const table of ['notification_contacts', 'notification_push_subscriptions', 'notification_outbox']) {
    assert.match(migration, new RegExp('CREATE POLICY ' + table + '_service_role_all\\s+ON public\\.' + table + '\\s+FOR ALL TO service_role', 'i'));
  }
  assert.doesNotMatch(migration, /TO\s+(anon|authenticated)\b/i);
});
