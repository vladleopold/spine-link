import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const app = fs.readFileSync(new URL('../src/SpineApp.tsx', import.meta.url), 'utf8');
const api = fs.readFileSync(new URL('../api/github-upload.js', import.meta.url), 'utf8');
const main = fs.readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8');
const worker = fs.readFileSync(new URL('../public/notification-sw.js', import.meta.url), 'utf8');
const manager = fs.readFileSync(new URL('../supabase/functions/notification-push-subscription/index.ts', import.meta.url), 'utf8');
const publicKey = fs.readFileSync(new URL('../supabase/functions/notification-vapid-public-key/index.ts', import.meta.url), 'utf8');

test('push permission is requested only from an explicit consent action', () => {
  const start = app.indexOf('const enableAnonymousPushNotifications');
  const end = app.indexOf('const revokeAnonymousPushNotifications', start);
  assert.ok(start >= 0 && end > start);
  const handler = app.slice(start, end);
  assert.match(handler, /if \(!isPushConsentChecked\)/);
  assert.match(handler, /Notification\.requestPermission\(\)/);
  assert.match(handler, /consent:\s*true/);
  assert.match(app, /consentPurpose: "all_updates"/);
  assert.match(app, /upload-status and recovery push notifications/);
  assert.match(app, /push endpoint is HMAC-indexed/);
  assert.match(app, /encrypted subscription is linked only to your verified uploads/);
  assert.match(app, /revoke access here at any time/);
  assert.match(app, /checked=\{isPushConsentChecked\}/);
  assert.match(app, /onChange=\{\(event\) => setIsPushConsentChecked\(event\.currentTarget\.checked\)\}/);
});

test('browser keeps the recovery key ephemeral and sends proof only to the trusted API', () => {
  assert.match(app, /recoverySecretToSave \|\| recoverySecretInput\.trim\(\)/);
  assert.match(app, /register-anonymous-push-subscription/);
  assert.match(app, /revoke-anonymous-push-subscription/);
  assert.match(api, /normalizeRecoverySecret\(body\?\.recoverySecret\)/);
  assert.match(api, /hashRecoverySecret\(recoverySecret\)/);
  assert.match(api, /ownerAnonId/);
  assert.match(api, /ownerRecoveryHash/);
  assert.match(api, /timingSafeEqual/);
  assert.match(api, /Authorization:\s*'Bearer '\s*\+\s*token/);
  assert.doesNotMatch(app, /localStorage\.setItem\([^\n]*recovery/i);
  assert.doesNotMatch(app, /sessionStorage\.setItem\([^\n]*recovery/i);
});

test('public VAPID key endpoint returns only the public key', () => {
  assert.match(publicKey, /get_notification_vapid_public_key/);
  assert.match(publicKey, /publicKey:\s*key/);
  assert.doesNotMatch(publicKey, /notification_vapid_private_key|privateKey/);
});

test('push manager verifies the GitHub server principal before database writes', () => {
  assert.match(manager, /request\.headers\.get\("authorization"\)[\s\S]*\.match\(\/\^Bearer/);
  assert.match(manager, /githubRequest\("\/user"/);
  assert.match(manager, /user\?\.login !== "vladleopold"/);
  assert.match(manager, /repository\?\.permissions\?\.push !== true/);
  assert.match(manager, /body\.consent !== true/);
  assert.match(manager, /register_notification_push_subscriptions/);
  assert.match(manager, /revoke_notification_push_subscriptions/);
  assert.doesNotMatch(manager, /console\.(log|error)/);
});

test('push service worker displays generic messages and only navigates same-origin URLs', () => {
  assert.match(worker, /addEventListener\("push"/);
  assert.match(worker, /showNotification/);
  assert.match(worker, /candidate\.origin === self\.location\.origin/);
  assert.match(worker, /addEventListener\("notificationclick"/);
  assert.doesNotMatch(worker, /fetch\(|localStorage|indexedDB/);
});

test('cache cleanup preserves the independently opted-in push service worker', () => {
  assert.match(main, /isNotificationWorker/);
  assert.match(main, /notification-sw\.js/);
  assert.match(main, /isNotificationWorker \? Promise\.resolve\(false\) : registration\.unregister\(\)/);
});


test('trusted push manager supports bulk revocation when an anonymous recovery key is revoked', () => {
  assert.match(manager, /operation !== "revoke-uploads"/);
  assert.match(manager, /revoke_notification_push_uploads/);
  assert.match(manager, /p_upload_ids:\s*uploadIds/);
});

test('revoking the recovery key also unsubscribes this browser push endpoint', () => {
  const start = app.indexOf('const revokeAnonymousRecoveryKey');
  const end = app.indexOf('const recoverAnonymousLibrary', start);
  assert.ok(start >= 0 && end > start);
  const handler = app.slice(start, end);
  assert.match(handler, /getRegistration\(["']\/["']\)/);
  assert.match(handler, /pushManager\.getSubscription\(\)/);
  assert.match(handler, /subscription\\.unsubscribe\\(\\)/);
});
