import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright';
import { createProductionSmokeMetricsResponse } from '../scripts/lib/production-smoke-metrics.mjs';

const site = process.env.SITE;
assert.ok(site, 'SITE must point at the public production site');

const previewId = 'anniu-2026-10-24T02-06-22-726Z';
const expectedAnimations = ['animation', 'animation2', 'animation3'];
const browser = await chromium.launch({
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const pageErrors = [];
const consoleErrors = [];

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

page.on('pageerror', error => pageErrors.push(String(error)));
page.on('console', message => {
  if (message.type() === 'error') consoleErrors.push(message.text());
});

try {
  const response = await page.goto(
    site + '/p/' + previewId + '?animation=animation',
    { waitUntil: 'domcontentloaded', timeout: 60000 },
  );
  assert.equal(response?.status(), 200, 'anniu public preview route must return HTTP 200');

  await page.waitForFunction(() => {
    const status = document.querySelector('#player')?.dataset.previewStatus || '';
    return status === 'ready' || status === 'blocked';
  }, null, { timeout: 60000 });

  const initial = await page.evaluate(() => {
    const player = document.querySelector('#player');
    const config = JSON.parse(document.querySelector('#spine-preview-config')?.textContent || '{}');
    const set = config.sets?.[0] || {};
    return {
      status: player?.dataset.previewStatus || '',
      error: player?.dataset.previewError || '',
      detail: player?.dataset.previewErrorDetail || '',
      sourceVersion: set.skeletonVersion || '',
      runtimeOverride: set.runtimeVersionOverride || '',
      jsonUrl: set.jsonUrl || '',
      atlasUrl: set.atlasUrl || '',
      animation: player?.dataset.previewAnimation || '',
      animations: Array.from(document.querySelectorAll('#animation-menu button'))
        .map(button => button.textContent.trim()).filter(Boolean),
      runtimeUrls: performance.getEntriesByType('resource').map(item => item.name)
        .filter(url => /vendor-spine-player-3\.8\.js(?:[?#]|$)/i.test(url)),
    };
  });

  assert.equal(initial.status, 'ready',
    'anniu must load the actual production Spine player: ' + JSON.stringify(initial));
  assert.equal(initial.sourceVersion, '2.1.27',
    'the target page must identify its original Spine 2.1.27 source');
  assert.equal(initial.runtimeOverride, '3.8',
    'the legacy JSON must use the pinned Spine 3.8 runtime');
  assert.match(initial.jsonUrl, /anniu\.json\.spine38/,
    'the player must load the derived JSON without replacing source assets');
  assert.match(initial.jsonUrl, /spineRuntime=2\.1-to-3\.8/,
    'the derived asset must use the strict 2.1-to-3.8 conversion route');
  assert.match(initial.atlasUrl, /anniu\.atlas/,
    'the original atlas must remain on the native asset path');
  assert.ok(initial.runtimeUrls.some(url => url.includes('/vendor-spine-player-3.8.js')),
    'the production page must load the same-origin Spine 3.8 player');
  assert.deepEqual(initial.animations, expectedAnimations,
    'the public animation menu must expose all three original clips');

  const assets = await page.evaluate(async ({ jsonUrl, atlasUrl }) => {
    const [jsonResponse, atlasResponse] = await Promise.all([
      fetch(jsonUrl, { cache: 'no-store' }),
      fetch(atlasUrl, { cache: 'no-store' }),
    ]);
    const jsonText = await jsonResponse.text();
    const atlasText = await atlasResponse.text();
    let json = null;
    try { json = JSON.parse(jsonText); } catch {}
    const atlasPage = atlasText.split(/\r?\n/)
      .map(line => line.trim())
      .find(line => /\.png(?:\?|$)/i.test(line)) || '';
    let textureStatus = 0;
    let textureType = '';
    let textureBytes = 0;
    if (atlasPage) {
      const textureUrl = new URL(atlasPage, atlasUrl).href;
      const textureResponse = await fetch(textureUrl, { cache: 'no-store' });
      textureStatus = textureResponse.status;
      textureType = textureResponse.headers.get('content-type') || '';
      textureBytes = (await textureResponse.arrayBuffer()).byteLength;
    }
    return {
      jsonStatus: jsonResponse.status,
      jsonContentType: jsonResponse.headers.get('content-type') || '',
      conversion: jsonResponse.headers.get('x-spine-link-converted') || '',
      conversionLossCount: jsonResponse.headers.get('x-spine-link-conversion-loss-count') || '',
      convertedVersion: json?.skeleton?.spine || '',
      boneCount: Array.isArray(json?.bones) ? json.bones.length : 0,
      animationNames: Object.keys(json?.animations || {}),
      atlasStatus: atlasResponse.status,
      atlasContentType: atlasResponse.headers.get('content-type') || '',
      atlasPage,
      textureStatus,
      textureType,
      textureBytes,
    };
  }, { jsonUrl: initial.jsonUrl, atlasUrl: initial.atlasUrl });

  assert.equal(assets.jsonStatus, 200, 'converted production skeleton must return HTTP 200: ' + JSON.stringify(assets));
  assert.ok(assets.jsonContentType.includes('application/json'), 'converted skeleton must be JSON');
  assert.equal(assets.conversion, 'spine-2.1-json-to-3.8-json');
  assert.equal(assets.conversionLossCount, '0', 'the verified source subset must convert without loss');
  assert.equal(assets.convertedVersion, '3.8.99');
  assert.ok(assets.boneCount > 0, 'converted production skeleton must contain bones');
  assert.deepEqual(assets.animationNames, expectedAnimations);
  assert.equal(assets.atlasStatus, 200, 'original atlas must load');
  assert.ok(assets.atlasContentType.includes('text/plain'));
  assert.match(assets.atlasPage, /anniu\.png/i, 'atlas must declare the original texture');
  assert.equal(assets.textureStatus, 200, 'atlas texture must load from production');
  assert.ok(assets.textureType.includes('image/png'));
  assert.ok(assets.textureBytes > 0, 'texture response must not be empty');

  const canvas = page.locator('#player canvas').first();
  await canvas.waitFor({ state: 'visible', timeout: 15000 });
  const dimensions = await canvas.evaluate(element => ({
    width: element.width,
    height: element.height,
  }));
  assert.ok(dimensions.width > 100 && dimensions.height > 100,
    'production player must create a real render surface: ' + JSON.stringify(dimensions));

  const frameEvidence = [];
  for (const animationName of expectedAnimations) {
    const clicked = await page.evaluate(name => {
      const button = Array.from(document.querySelectorAll('#animation-menu button'))
        .find(item => item.textContent.trim() === name);
      if (!button) return false;
      button.click();
      return true;
    }, animationName);
    assert.equal(clicked, true, 'public player must expose a selectable button for ' + animationName);

    await page.waitForFunction(name =>
      document.querySelector('#player')?.dataset.previewAnimation === name,
    animationName, { timeout: 15000 });

    await page.waitForTimeout(150);
    const frameA = await canvas.screenshot();
    await page.waitForTimeout(350);
    const frameB = await canvas.screenshot();
    const hashA = createHash('sha256').update(frameA).digest('hex');
    const hashB = createHash('sha256').update(frameB).digest('hex');
    assert.notEqual(hashA, hashB,
      'production animation ' + animationName + ' must change rendered canvas pixels');
    frameEvidence.push({ animation: animationName, hashA, hashB });
  }

  assert.deepEqual(pageErrors, [], 'anniu production player must not emit JavaScript errors');
  const relevantConsoleErrors = consoleErrors.filter(message =>
    !/Failed to load resource:.*status of 404/.test(message));
  assert.deepEqual(relevantConsoleErrors, [],
    'anniu production player must not emit runtime console errors: ' + JSON.stringify(relevantConsoleErrors));

  console.log('PASS PRODUCTION SPINE 2.1.27 ANNIU PLAYBACK', JSON.stringify({
    previewId,
    sourceVersion: initial.sourceVersion,
    runtime: initial.runtimeOverride,
    bones: assets.boneCount,
    animations: frameEvidence,
    canvas: dimensions,
    assets,
  }));
} catch (error) {
  const { mkdir } = await import('node:fs/promises');
  await mkdir('artifacts', { recursive: true });
  await page.screenshot({
    path: 'artifacts/spine21-production-anniu-diagnostic.png',
    fullPage: true,
    timeout: 15000,
  }).catch(() => {});
  throw error;
} finally {
  await browser.close();
}
