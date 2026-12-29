import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright';
import { createProductionSmokeMetricsResponse } from '../scripts/lib/production-smoke-metrics.mjs';

const site = process.env.SITE;
assert.ok(site, 'SITE must point at the public preview site');
const binaryId = 'Spine-animation-2026-11-20T10-01-52-055Z';
const unityTextAssetId = 'Spine-animation-2026-11-27T04-40-28-926Z';
const browser = await chromium.launch({
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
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
const pageErrors = [];
const conversionResponses = [];
const conversionRequestFailures = [];
const textureResponses = [];
const textureRequestFailures = [];
const skeletonResponses = [];
const skeletonRequestFailures = [];
page.on('pageerror', error => {\n  const detail = {name:error?.name || 'Error', message:error?.message || String(error), stack:error?.stack || ''};\n  pageErrors.push(detail);\n  console.error('BROWSER_PAGE_ERROR', JSON.stringify(detail));\n});

const november18TextureResponses = [];
const november18TextureFailures = [];
page.on('requestfailed', request => {
  if (/illust_dating22_2(?:_2|_3)?\.png(?:[?#]|$)/i.test(request.url())) {
    november18TextureFailures.push({
      url: request.url(),
      error: request.failure()?.errorText || 'unknown',
      redirectedFrom: request.redirectedFrom()?.url() || '',
    });
  }
});
page.on('response', response => {
  if (!/illust_dating22_2(?:_2|_3)?\.png(?:[?#]|$)/i.test(response.url())) return;
  november18TextureResponses.push((async () => {
    const headers = await response.allHeaders();
    return {
      url: response.url(),
      status: response.status(),
      contentType: headers['content-type'] || '',
      location: headers.location || '',
      assetDelivery: headers['x-spine-link-asset-delivery'] || '',
      accessControlAllowOrigin: headers['access-control-allow-origin'] || '',
      contentLength: headers['content-length'] || '',
      redirectedFrom: response.request().redirectedFrom()?.url() || '',
    };
  })());
});

page.on('requestfailed', request => {
  if (/youbeier_1\.png(?:[?#]|$)/i.test(request.url())) {
    textureRequestFailures.push({url:request.url(),error:request.failure()?.errorText || 'unknown'});
  }
});
page.on('response', response => {
  if (!/youbeier_1\.png(?:[?#]|$)/i.test(response.url())) return;
  textureResponses.push((async () => {
    const headers = await response.allHeaders();
    return {
      url: response.url(),
      status: response.status(),
      contentType: headers['content-type'] || '',
      location: headers.location || '',
      accessControlAllowOrigin: headers['access-control-allow-origin'] || '',
      contentLength: headers['content-length'] || '',
    };
  })());
});
page.on('requestfailed', request => {
  if (/youbeier_1\.skel(?:[?#]|$)/i.test(request.url())) {
    skeletonRequestFailures.push({url:request.url(),error:request.failure()?.errorText || 'unknown'});
  }
});
page.on('response', response => {
  if (!/youbeier_1\.skel(?:[?#]|$)/i.test(response.url())) return;
  skeletonResponses.push((async () => {
    const headers = await response.allHeaders();
    const body = await response.body();
    const versionByteCount = body.length > 8 ? body[8] : 0;
    const binaryVersion = versionByteCount >= 2
      ? body.subarray(9, 9 + versionByteCount - 1).toString('utf8')
      : '';
    return {
      url: response.url(),
      status: response.status(),
      contentType: headers['content-type'] || '',
      binaryRepair: headers['x-spine-link-binary-repair'] || '',
      originalLength: headers['x-spine-link-binary-original-length'] || '',
      contentLength: headers['content-length'] || '',
      binaryVersion,
      byteLength: body.length,
    };
  })());
});

page.on('requestfailed', request => {
  if (/\/(?:B507201|20938824)\.(?:skel\.json|atlas(?:\.txt)?\.spine(?:37|43))(?:[?#]|$)/i.test(request.url())) {
    conversionRequestFailures.push({url:request.url(),error:request.failure()?.errorText || 'unknown'});
  }
});
page.on('response', response => {
  const url = response.url();
  if (!/\/(?:B507201|20938824)\.(?:skel\.json|atlas(?:\.txt)?\.spine(?:37|43))(?:[?#]|$)/i.test(url)) return;
  conversionResponses.push((async () => {
    const headers = await response.allHeaders();
    let body = '';
    try { body = await response.text(); } catch (error) { body = '[body read failed] ' + String(error); }
    let json = null;
    if (url.includes('B507201.skel.json')) {
      try { json = JSON.parse(body); } catch {}
    }
    return {
      url,
      status: response.status(),
      contentType: headers['content-type'] || '',
      converted: headers['x-spine-link-converted'] || '',
      conversionLossCount: headers['x-spine-link-conversion-loss-count'] || '',
      conversionMaxImpact: headers['x-spine-link-conversion-max-impact'] || '',
      reportedLossCount: headers['x-spine-link-conversion-reported-loss-count'] || '',
      reportedMaxImpact: headers['x-spine-link-conversion-reported-max-impact'] || '',
      acceptedControlCount: headers['x-spine-link-conversion-accepted-control-count'] || '',
      conversionWarnings: headers['x-spine-link-conversion-warnings'] || '',
      conversionPolicy: headers['x-spine-link-conversion-policy'] || '',
      bodyBytes: Buffer.byteLength(body),
      bodyPreview: body.slice(0, 1200),
      jsonVersion: json?.skeleton?.spine || '',
      boneCount: Array.isArray(json?.bones) ? json.bones.length : 0,
      scaleControlBones: Array.isArray(json?.bones)
        ? json.bones.filter(bone => ['root', 'chain1', 'bag3_7'].includes(bone.name)).map(bone => ({
            name: bone.name,
            scaleX: bone.scaleX ?? 1,
            scaleY: bone.scaleY ?? 1,
            transform: bone.transform || 'normal',
            rotation: bone.rotation ?? 0,
          }))
        : [],
      animationCount: json?.animations && typeof json.animations === 'object' ? Object.keys(json.animations).length : 0,
    };
  })());
});

async function openAndWait(id, query = '') {
  const response = await page.goto(site + '/p/' + id + query, {
    waitUntil: 'domcontentloaded',
    timeout: 60000,
  });
  assert.equal(response?.status(), 200, id + ' preview route must return HTTP 200');
  await page.waitForFunction(() => {
    const player = document.querySelector('#player');
    return player?.dataset.previewStatus === 'blocked' ||
      player?.dataset.previewStatus === 'ready';
  }, null, { timeout: 60000 });
  return page.evaluate(() => {
    const player = document.querySelector('#player');
    const config = JSON.parse(document.querySelector('#spine-preview-config')?.textContent || '{}');
    const set = config.sets?.[0] || {};
    return {
      version: set.skeletonVersion || '',
      runtimeOverride: set.runtimeVersionOverride || '',
      jsonUrl: set.jsonUrl || '',
      skelUrl: set.skelUrl || '',
      atlasUrl: set.atlasUrl || '',
      status: player?.dataset.previewStatus || '',
      blockedCode: player?.dataset.previewError || '',
      errorDetail: player?.dataset.previewErrorDetail || '',
      message: document.querySelector('[data-preview-blocked]')?.textContent || '',
      boneCount: Number(player?.dataset.previewRuntimeBoneCount || 0),
      animationCount: Number(player?.dataset.previewRuntimeAnimationCount || 0),
      animation: player?.dataset.previewAnimation || '',
      runtimeScaleX: Number(player?.dataset.previewRuntimeScaleX || NaN),
      runtimeScaleY: Number(player?.dataset.previewRuntimeScaleY || NaN),
      runtimeControlState: player?.dataset.previewRuntimeControlState || '',
    };
  });
}

try {
  const binaryState = await openAndWait(binaryId, '?animation=__SPINE_AUTO__');
  console.log('SPINE37_BINARY_STATE', JSON.stringify(binaryState));
  assert.ok(binaryState.version.startsWith('3.7.'), 'fixture must be a Spine 3.7 source');
  assert.equal(binaryState.runtimeOverride, '4.3', 'Spine 3.7 binary must use the converted 4.3 runtime');
  assert.match(binaryState.jsonUrl, /B507201\.skel\.json/);
  assert.match(binaryState.jsonUrl, /spine37-binary-convert-v2/,
    'the preview must request a fresh conversion cache key');
  assert.match(binaryState.atlasUrl, /B507201\.atlas\.txt\.spine(?:37|43)/);
  let responses = await Promise.all(conversionResponses);
  console.log('SPINE37_CONVERSION_ASSET_RESPONSES', JSON.stringify(responses));
  console.log('SPINE37_CONVERSION_REQUEST_FAILURES', JSON.stringify(conversionRequestFailures));
  console.log('SPINE37_BROWSER_ERRORS', JSON.stringify(pageErrors));
  if (binaryState.status !== 'ready') {
    await import('node:fs/promises').then(fs => fs.mkdir('artifacts', {recursive:true}));
    await page.screenshot({path:'artifacts/spine37-binary-diagnostic.png',fullPage:true}).catch(error =>
      console.error('SPINE37 screenshot failed', String(error)));
  }
  const skeletonResponse = responses.find(item => item.url.includes('B507201.skel.json'));
  const atlasResponse = responses.find(item => item.url.includes('B507201.atlas.txt.spine37'));
  assert.ok(skeletonResponse, 'converted 3.7 skeleton response must be observed: ' + JSON.stringify(responses));

  // Canonical source provenance is pinned below so the production parity check is reproducible.
// This E2E intentionally compares fresh converter output with the live API response.
// Compare the production API response with a fresh conversion of the exact
  // source binary from the public asset repository. This keeps the real fixture
  // in its canonical repository instead of checking in a duplicate 2.4 MB file.
  const sourceBinaryUrl = 'https://raw.githubusercontent.com/vladleopold/spine/cf4ce6a75b3be6204301969b9fb8d91d5a4e86bd/library_02/Spine-animation-2026-11-20T10-01-52-055Z/B507201.skel';
  const sourceBinaryResponse = await fetch(sourceBinaryUrl);
  assert.equal(sourceBinaryResponse.status, 200, 'canonical production Spine 3.7 source binary must be downloadable');
  const sourceBinary = new Uint8Array(await sourceBinaryResponse.arrayBuffer());
  assert.ok(sourceBinary.byteLength > 0, 'canonical production Spine 3.7 source binary must not be empty');
  const { Converter } = await import('spine-converter');
  const sourceConverter = await Converter.load();
  const sourceDetection = sourceConverter.detect(sourceBinary);
  assert.equal(sourceDetection.format, 'binary', 'canonical fixture must be a binary Spine export');
  assert.match(sourceDetection.version, /^3\.7(?:\.|$)/, 'canonical fixture must identify as Spine 3.7');
  const directConversion = sourceConverter.convert(sourceBinary, {
    targetVersion: '4.3',
    targetFormat: 'json',
  });
  const directJson = JSON.parse(new TextDecoder().decode(directConversion.data));
  const directScaleControlBones = directJson.bones
    .filter(bone => ['root', 'chain1', 'bag3_7'].includes(bone.name))
    .map(({ name, scaleX, scaleY }) => ({
      name,
      scaleX: scaleX ?? 1,
      scaleY: scaleY ?? 1,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  console.log('SPINE37_CANONICAL_SOURCE_CONVERSION', JSON.stringify({
    sourceBytes: sourceBinary.byteLength,
    sourceVersion: sourceDetection.version,
    reportedLossCount: directConversion.lossCount,
    reportedMaxImpact: directConversion.maxImpact,
    scaleControlBones: directScaleControlBones,
  }));
  assert.ok(atlasResponse, 'converted 3.7 atlas response must be observed: ' + JSON.stringify(responses));
  assert.equal(skeletonResponse.status, 200, 'converted 3.7 skeleton HTTP response: ' + JSON.stringify(skeletonResponse));
  assert.equal(skeletonResponse.conversionPolicy, 'spine35-atlas-aware-loss-checked-v2',
    'production must serve the current explicit conversion policy: ' + JSON.stringify(skeletonResponse));
  assert.ok(skeletonResponse.contentType.includes('application/json'),
    'converted 3.7 skeleton must be served as JSON: ' + JSON.stringify(skeletonResponse));
  assert.equal(skeletonResponse.boneCount, 108,
    'production Spine 3.7 fixture must retain its exact 108-bone structure: ' + JSON.stringify(skeletonResponse));
  assert.equal(skeletonResponse.animationCount, 28,
    'production Spine 3.7 fixture must retain its exact 28-animation structure: ' + JSON.stringify(skeletonResponse));
  assert.equal(skeletonResponse.conversionLossCount, '0',
    'the identity-scale player contract must have zero effective conversion losses');
  assert.equal(skeletonResponse.conversionMaxImpact, 'none');
  assert.equal(skeletonResponse.reportedLossCount, '3',
    'retain the converter raw loss count rather than hiding its diagnostics');
  assert.equal(skeletonResponse.reportedMaxImpact, 'control');
  assert.equal(skeletonResponse.acceptedControlCount, '3',
    'all three source-scale control diagnostics are accepted only by the guarded preview policy');
  assert.deepEqual(
    skeletonResponse.scaleControlBones.map(bone => bone.name).sort(),
    ['bag3_7', 'chain1', 'root'],
    'the converted JSON must retain all three source bones named by the control diagnostics',
  );
  assert.deepEqual(
    skeletonResponse.scaleControlBones
      .map(({ name, scaleX, scaleY }) => ({ name, scaleX, scaleY }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    directScaleControlBones,
    'production API conversion must match a fresh conversion of the exact canonical source binary',
  );
  assert.deepEqual(
    skeletonResponse.scaleControlBones
      .map(({ name, scaleX, scaleY }) => ({ name, scaleX, scaleY }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    [
      { name: 'bag3_7', scaleX: 1, scaleY: 1 },
      { name: 'chain1', scaleX: 1, scaleY: 1 },
      { name: 'root', scaleX: 1, scaleY: 1 },
    ],
    'the production fixture currently has identity setup scales on all three control bones; do not confuse this with proof that non-identity source scales survive conversion',
  );
  for (const bonePath of ['bones.root', 'bones.chain1', 'bones.bag3_7']) {
    assert.ok(skeletonResponse.conversionWarnings.includes(`skeleton.scale.approximated@${bonePath}:control`),
      'conversion warning must expose ' + bonePath + ': ' + JSON.stringify(skeletonResponse));
  }
  assert.ok(atlasResponse.status === 200 && atlasResponse.bodyBytes > 0,
    'converted 3.7 atlas must be served with content: ' + JSON.stringify(atlasResponse));
  assert.equal(binaryState.status, 'ready', 'converted Spine 3.7 binary must play');
  assert.equal(binaryState.boneCount, 108, 'Spine 3.7 player must load all 108 production fixture bones');
  assert.equal(binaryState.animationCount, 28, 'Spine 3.7 player must load all 28 production fixture animations');
  assert.equal(binaryState.runtimeScaleX, 1, 'Spine-Link must not apply a runtime skeleton X scale');
  assert.equal(binaryState.runtimeScaleY, 1, 'Spine-Link must not apply a runtime skeleton Y scale');
  assert.equal(binaryState.runtimeControlState, 'identity',
    'converted Spine 3.7 playback must pass the runtime scale/flip invariant before becoming ready');

  const binaryAnimationNames = (await page.locator('#animation-menu button').allTextContents())
    .map(name => name.trim()).filter(Boolean);
  assert.ok(binaryState.animation,
    'Spine 3.7 automatic animation selection must resolve to a real track');
  assert.ok(binaryAnimationNames.includes(binaryState.animation),
    'Selected Spine 3.7 animation must exist in the player menu: ' +
      JSON.stringify({selected:binaryState.animation,available:binaryAnimationNames}));
  const binaryCanvas = page.locator('#player canvas').first();
  await binaryCanvas.waitFor({state:'visible',timeout:15000});
  const binaryCanvasDimensions = await binaryCanvas.evaluate(element => ({
    width:element.width,height:element.height
  }));
  assert.ok(binaryCanvasDimensions.width > 100 && binaryCanvasDimensions.height > 100,
    'Spine 3.7 canvas must have a real render surface: ' + JSON.stringify(binaryCanvasDimensions));
  const binaryFrameA = await binaryCanvas.screenshot();
  await page.waitForTimeout(1400);
  const binaryFrameB = await binaryCanvas.screenshot();
  const binaryFrameHashA = createHash('sha256').update(binaryFrameA).digest('hex');
  const binaryFrameHashB = createHash('sha256').update(binaryFrameB).digest('hex');
  assert.notEqual(binaryFrameHashA,binaryFrameHashB,
    'Spine 3.7 animation ' + binaryState.animation + ' must visibly advance between canvas frames');
  console.log('SPINE37_REAL_PLAYBACK_FRAMES',JSON.stringify({
    animation:binaryState.animation,
    dimensions:binaryCanvasDimensions,
    frameA:binaryFrameHashA,
    frameB:binaryFrameHashB
  }));

  const actorAssetResponses = [];
  page.on('response', response => {
    const url = response.url();
    if (!/\/Actor_3\.(?:json|atlas)\.spine37(?:[?#]|$)/i.test(url)) return;
    actorAssetResponses.push((async () => {
      const headers = await response.allHeaders();
      let body = Buffer.alloc(0);
      try { body = await response.body(); } catch {}
      return {
        url,
        status: response.status(),
        contentType: headers['content-type'] || '',
        converted: headers['x-spine-link-converted'] || '',
        conversionLossCount: headers['x-spine-link-conversion-loss-count'] || '',
        bodyBytes: body.byteLength,
      };
    })());
  });
  const actorState = await openAndWait(
    'Actor_3-2026-12-10T16-22-31-406Z',
    '?animation=attack',
  );
  console.log('SPINE35_ACTOR3_STATE', JSON.stringify(actorState));
  assert.equal(actorState.version, '3.5.43', 'Actor_3 must retain its Spine 3.5.43 source version');
  assert.equal(actorState.runtimeOverride, '3.7', 'Spine 3.5 JSON must use the converted Spine 3.7 runtime');
  assert.match(actorState.jsonUrl, /Actor_3\.json\.spine37/);
  assert.match(actorState.atlasUrl, /Actor_3\.atlas\.spine37/);
  assert.equal(actorState.status, 'ready', 'converted Spine 3.5 Actor_3 preview must initialize');
  assert.ok(actorState.boneCount > 0, 'Actor_3 runtime must load its skeleton bones');
  assert.equal(actorState.animationCount, 12, 'Actor_3 must retain all 12 source animations');
  assert.equal(actorState.animation, 'attack', 'the requested attack animation must be selected');
  const actorAssetResults = await Promise.all(actorAssetResponses);
  console.log('SPINE35_ACTOR3_ASSETS', JSON.stringify(actorAssetResults));
  assert.ok(actorAssetResults.some(item =>
    item.url.includes('Actor_3.json.spine37') &&
    item.status === 200 &&
    item.contentType.includes('application/json') &&
    item.bodyBytes > 0 &&
    item.conversionLossCount === '0'
  ), 'Actor_3 converted JSON must load with zero conversion losses');
  assert.ok(actorAssetResults.some(item =>
    item.url.includes('Actor_3.atlas.spine37') &&
    item.status === 200 &&
    item.bodyBytes > 0
  ), 'Actor_3 converted atlas must load successfully');
  const actorAnimationNames = (await page.locator('#animation-menu button').allTextContents())
    .map(name => name.trim()).filter(Boolean);
  assert.ok(actorAnimationNames.includes('attack'),
    'Actor_3 attack animation must be available in the player menu');
  const actorCanvas = page.locator('#player canvas').first();
  await actorCanvas.waitFor({state:'visible',timeout:15000});
  const actorCanvasDimensions = await actorCanvas.evaluate(element => ({
    width: element.width, height: element.height
  }));
  assert.ok(actorCanvasDimensions.width > 100 && actorCanvasDimensions.height > 100,
    'Actor_3 must have a real canvas render surface: ' + JSON.stringify(actorCanvasDimensions));
  const actorFrameA = await actorCanvas.screenshot();
  await page.waitForTimeout(650);
  const actorFrameB = await actorCanvas.screenshot();
  const actorFrameHashA = createHash('sha256').update(actorFrameA).digest('hex');
  const actorFrameHashB = createHash('sha256').update(actorFrameB).digest('hex');
  assert.notEqual(actorFrameHashA, actorFrameHashB,
    'Actor_3 attack animation must visibly advance between rendered canvas frames');
  console.log('SPINE35_ACTOR3_REAL_PLAYBACK', JSON.stringify({
    animation: actorState.animation,
    dimensions: actorCanvasDimensions,
    frameA: actorFrameHashA,
    frameB: actorFrameHashB,
  }));
  assert.deepEqual(pageErrors, [], 'Actor_3 and Unity TextAsset previews must not throw browser JavaScript errors; full stacks: ' + JSON.stringify(pageErrors));

  const unityState = await openAndWait(unityTextAssetId, '?animation=__SPINE_AUTO__');
  console.log('SPINE_UNITY_TEXTASSET_STATE', JSON.stringify(unityState));\n  console.log('SPINE_UNITY_TEXTASSET_BROWSER_ERRORS', JSON.stringify(pageErrors, null, 2));\n  assert.deepEqual(pageErrors, [], 'Unity TextAsset preview must not throw browser JavaScript errors; full stacks: ' + JSON.stringify(pageErrors));
  assert.equal(unityState.version, '4.2.42', 'Unity TextAsset wrapper must preserve its embedded Spine version');
  assert.equal(unityState.runtimeOverride, '', 'Unity-wrapped 4.2 JSON must use its matching 4.2 runtime');
  assert.match(unityState.jsonUrl, /20938824\.skel\.json/);
  assert.equal(unityState.status, 'ready', 'Unity TextAsset skeleton must play after JSON extraction');
  assert.equal(unityState.boneCount, 103, 'Unity TextAsset preview must load all 103 fixture bones');
  assert.equal(unityState.animationCount, 1, 'Unity TextAsset preview must load its exact single animation');
  assert.equal(unityState.animation, 'animation', '__SPINE_AUTO__ must resolve to the runtime animation');
  responses = await Promise.all(conversionResponses);
  assert.ok(responses.some(item => item.url.includes('20938824.skel.json') && item.status === 200 && item.contentType.includes('application/json')),
    'Unity TextAsset asset response must be served as Spine JSON');

  if (process.env.VERIFY_LARGE_TEXTURE === '1') {
    const november18State = await openAndWait(
      'Spine-animation-2026-11-18T16-53-44-355Z',
      '?animation=__SPINE_AUTO__',
    );
    const november18TextureNetwork = await Promise.all(november18TextureResponses);
    console.log('SPINE_411_NOV18_STATE', JSON.stringify(november18State));
    console.log('SPINE_411_NOV18_TEXTURE_NETWORK', JSON.stringify(november18TextureNetwork));
    console.log('SPINE_411_NOV18_TEXTURE_FAILURES', JSON.stringify(november18TextureFailures));
    if (november18State.status !== 'ready') {
      await import('node:fs/promises').then(fs => fs.mkdir('artifacts', {recursive:true}));
      await page.screenshot({path:'artifacts/spine-411-nov18-diagnostic.png',fullPage:true}).catch(error =>
        console.error('November 18 preview screenshot failed', String(error)));
    }
    assert.match(november18State.version, /^4\.1\.11(?:\.|$)/,
      'the November 18 fixture must use its detected Spine 4.1.11 runtime: ' + JSON.stringify(november18State));
    assert.equal(november18State.status, 'ready',
      'the November 18 Spine 4.1.11 preview must initialize with all required atlas page textures: ' +
        JSON.stringify({state:november18State,textureNetwork:november18TextureNetwork,textureFailures:november18TextureFailures}));
    assert.ok(november18State.boneCount > 0,
      'the November 18 preview must load its binary skeleton bones');
    assert.ok(november18State.animationCount > 0,
      'the November 18 preview must expose real animations');
    assert.ok(november18State.animation,
      'the November 18 preview must resolve a real automatic animation');
    assert.ok(november18TextureNetwork.some(item =>
      item.status === 200 && item.contentType.includes('image/png') &&
      (item.url.includes('illust_dating22_2.png') || item.location.includes('illust_dating22_2.png'))),
      'the main November 18 3.46 MB atlas texture must be delivered successfully: ' +
        JSON.stringify(november18TextureNetwork));
    assert.deepEqual(november18TextureFailures, [],
      'the November 18 atlas image requests must not fail: ' + JSON.stringify(november18TextureFailures));
    const november18Canvas = page.locator('#player canvas').first();
    await november18Canvas.waitFor({state:'visible',timeout:15000});
    const november18Dimensions = await november18Canvas.evaluate(element => ({
      width:element.width,height:element.height
    }));
    assert.ok(november18Dimensions.width > 100 && november18Dimensions.height > 100,
      'the November 18 preview must have a real render surface: ' + JSON.stringify(november18Dimensions));
    const november18FrameA = await november18Canvas.screenshot();
    await page.waitForTimeout(900);
    const november18FrameB = await november18Canvas.screenshot();
    const november18FrameHashA = createHash('sha256').update(november18FrameA).digest('hex');
    const november18FrameHashB = createHash('sha256').update(november18FrameB).digest('hex');
    assert.notEqual(november18FrameHashA, november18FrameHashB,
      'the November 18 Spine 4.1.11 animation must visibly advance between frames');
    console.log('SPINE_411_NOV18_REAL_PLAYBACK', JSON.stringify({
      animation:november18State.animation,
      dimensions:november18Dimensions,
      frameA:november18FrameHashA,
      frameB:november18FrameHashB,
    }));

    const largeTextureState = await openAndWait(
      'Spine-animation-2026-12-01T23-57-12-307Z',
      '?animation=__SPINE_AUTO__',
    );
    const largeTextureNetwork = await Promise.all(textureResponses);
    const largeSkeletonNetwork = await Promise.all(skeletonResponses);
    console.log('SPINE_LARGE_TEXTURE_STATE', JSON.stringify(largeTextureState));
    console.log('SPINE_LARGE_TEXTURE_NETWORK', JSON.stringify(largeTextureNetwork));
    console.log('SPINE_LARGE_TEXTURE_REQUEST_FAILURES', JSON.stringify(textureRequestFailures));
    console.log('SPINE_LARGE_SKELETON_NETWORK', JSON.stringify(largeSkeletonNetwork));
    console.log('SPINE_LARGE_SKELETON_REQUEST_FAILURES', JSON.stringify(skeletonRequestFailures));
    if (largeTextureState.status !== 'ready') {
      await import('node:fs/promises').then(fs => fs.mkdir('artifacts', {recursive:true}));
      await page.screenshot({path:'artifacts/spine-large-texture-diagnostic.png',fullPage:true}).catch(error =>
        console.error('Large texture screenshot failed', String(error)));
    }
    assert.equal(largeTextureState.status, 'ready',
      'the 4.2.08 production preview must load its repaired binary and 7.4 MB texture: ' +
        JSON.stringify({state:largeTextureState,textureNetwork:largeTextureNetwork,textureFailures:textureRequestFailures,skeletonNetwork:largeSkeletonNetwork,skeletonFailures:skeletonRequestFailures}));
    assert.equal(largeTextureState.version, '4.2.08', 'the binary header must be detected after UTF-8/Latin-1 repair');
    assert.match(largeTextureState.skelUrl, /spine-binary-utf8-latin1-repa/,
      'the repaired binary must have a distinct cache key');
    const repairedBinaryResponse = largeSkeletonNetwork.find(item =>
      item.status === 200 && item.binaryVersion === '4.2.08' &&
      item.byteLength > 1_000_000 && item.byteLength < 2_098_337);
    assert.ok(repairedBinaryResponse,
      'the browser must receive the restored 4.2.08 binary bytes, not the larger UTF-8 re-encoded file: ' +
        JSON.stringify(largeSkeletonNetwork));
    assert.ok(largeTextureState.boneCount > 0, 'the large-texture skeleton must load real bones');
    assert.ok(largeTextureState.animationCount > 0, 'the large-texture skeleton must expose real animations');
    assert.ok(largeTextureState.animation, 'automatic selection must resolve to a real animation');
    const rawTextureResponse = largeTextureNetwork.find(item =>
      (item.url.startsWith('https://raw.githubusercontent.com/') ||
        item.location.startsWith('https://raw.githubusercontent.com/')) && item.status === 200);
    assert.ok(rawTextureResponse, 'the large texture must be fetched from GitHub raw after the Vercel redirect: ' + JSON.stringify(largeTextureNetwork));
    assert.equal(rawTextureResponse.accessControlAllowOrigin, '*',
      'the raw texture response must permit cross-origin WebGL texture loading');
    const largeCanvas = page.locator('#player canvas').first();
    await largeCanvas.waitFor({state:'visible',timeout:15000});
    const largeCanvasDimensions = await largeCanvas.evaluate(element => ({width:element.width,height:element.height}));
    assert.ok(largeCanvasDimensions.width > 100 && largeCanvasDimensions.height > 100,
      'the large-texture preview must render to a real canvas: ' + JSON.stringify(largeCanvasDimensions));
  } else {
    console.log('SPINE_LARGE_TEXTURE_E2E_SKIPPED_ON_PR');
  }
  assert.deepEqual(pageErrors, [], 'all previews must not throw browser JavaScript errors');
  console.log(process.env.VERIFY_LARGE_TEXTURE === '1'
    ? 'SPINE_LEGACY_UNITY_AND_LARGE_TEXTURE_PREVIEWS_PASS'
    : 'SPINE_LEGACY_AND_UNITY_PREVIEWS_PASS');
} finally {
  await browser.close();
}
