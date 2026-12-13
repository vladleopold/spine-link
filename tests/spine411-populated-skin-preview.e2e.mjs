import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright';
import { createProductionSmokeMetricsResponse } from '../scripts/lib/production-smoke-metrics.mjs';

const site = process.env.SITE || 'https://spine-link.vercel.app';
const projectId = 'Spine-animation-2026-11-18T16-53-44-355Z';
const browser = await chromium.launch({
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl'],
});
const page = await browser.newPage({ viewport: { width: 1200, height: 780 } });
const pageErrors = [];
const missingAssets = [];

page.on('pageerror', error => pageErrors.push(String(error)));
page.on('response', response => {
  if (response.status() >= 400 && /\.(?:atlas|json|png|webp|skel)(?:[?#]|$)/i.test(response.url())) {
    missingAssets.push(response.status() + ' ' + response.url());
  }
});
await page.route('**/api/github-upload', async route => {
  let payload = {};
  try { payload = JSON.parse(route.request().postData() || '{}'); } catch {}
  const mocked = createProductionSmokeMetricsResponse(payload);
  if (!mocked) return route.continue();
  await route.fulfill({
    status: mocked.status,
    contentType: 'application/json',
    body: JSON.stringify(mocked.body),
  });
});

try {
  // Exercise the user's original share URL exactly as opened: no animation
  // query parameter. The library entry must now provide idle2 as its default.
  const response = await page.goto(
    site + '/p/' + projectId,
    { waitUntil: 'domcontentloaded', timeout: 60000 },
  );
  assert.equal(response?.status(), 200, 'target Spine preview must return HTTP 200');
  await page.waitForFunction(() => {
    const player = document.querySelector('#player');
    return player && ['ready', 'blocked'].includes(player.dataset.previewStatus || '');
  }, null, { timeout: 60000 });

  const state = await page.evaluate(() => {
    const player = document.querySelector('#player');
    return {
      status: player?.dataset.previewStatus || '',
      error: player?.dataset.previewError || '',
      errorDetail: player?.dataset.previewErrorDetail || '',
      skinFallback: player?.dataset.previewSkinFallback || '',
      runtimeSkin: player?.dataset.previewRuntimeSkin || '',
      animation: player?.dataset.previewAnimation || '',
      animationCount: Number(player?.dataset.previewRuntimeAnimationCount || 0),
      animationNames: player?.dataset.previewRuntimeAnimationNames || '',
      canvasCount: document.querySelectorAll('#player canvas').length,
    };
  });
  console.log('SPINE411_POPULATED_SKIN_STATE', JSON.stringify(state));

  assert.equal(state.status, 'ready',
    'the target binary skeleton must initialize instead of showing the blocked player: ' + JSON.stringify(state));
  assert.equal(state.skinFallback, 'populated-runtime-skin',
    'the player must replace the empty default skin with a populated runtime skin: ' + JSON.stringify(state));
  assert.ok(state.runtimeSkin, 'the selected runtime skin must have a name');
  assert.ok(state.animationCount > 0, 'the binary runtime must expose its animation tracks');
  assert.equal(state.animation, 'idle2',
    'the original no-query share URL must start the configured idle2 default animation: ' + JSON.stringify(state));
  assert.ok(state.canvasCount > 0, 'the Spine player must render a canvas');

  const canvas = page.locator('#player canvas').first();
  await canvas.waitFor({ state: 'visible', timeout: 15000 });
  const frameA = await canvas.screenshot();
  await page.waitForTimeout(1200);
  const frameB = await canvas.screenshot();
  const hashA = createHash('sha256').update(frameA).digest('hex');
  const hashB = createHash('sha256').update(frameB).digest('hex');
  assert.notEqual(hashA, hashB,
    'the selected animation must visibly advance between canvas frames');
  assert.deepEqual(missingAssets, [], 'the target Spine assets must all load: ' + JSON.stringify(missingAssets));
  assert.deepEqual(pageErrors, [], 'the target Spine player must not raise JavaScript errors: ' + JSON.stringify(pageErrors));
  console.log('PASS SPINE 4.1.11 POPULATED SKIN PLAYBACK', JSON.stringify({
    runtimeSkin: state.runtimeSkin,
    animation: state.animation,
    animationCount: state.animationCount,
    frameA: hashA,
    frameB: hashB,
  }));
} finally {
  await page.close();
  await browser.close();
}
