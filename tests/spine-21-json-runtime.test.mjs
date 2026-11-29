import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { convertSpine21JsonTo38 } from '../lib/spine-21-json-converter.js';

const source = JSON.parse(readFileSync(new URL('./fixtures/anniu-2.1.27.json', import.meta.url), 'utf8'));
const runtimeSource = structuredClone(source);
runtimeSource.skins.default._0000_anniu1.mesh_smoke = {
  type: 'mesh', path: '_0000_anniu1',
  uvs: [0, 0, 1, 0, 1, 1, 0, 1],
  triangles: [0, 1, 2, 2, 3, 0],
  vertices: [-10, -10, 10, -10, 10, 10, -10, 10],
  hull: 4,
};
runtimeSource.skins.default._0001_anniu2.weighted_mesh_smoke = {
  type: 'mesh', path: '_0001_anniu2',
  uvs: [0, 0, 1, 0, 1, 1],
  triangles: [0, 1, 2],
  vertices: [1, 0, -10, -10, 1, 1, 1, 10, -10, 1, 1, 2, 0, 10, 1],
  hull: 3,
};
runtimeSource.events = { footstep: { int: 2, float: 0.5, string: 'step' } };
runtimeSource.animations.animation.ffd = {
  default: {
    _0000_anniu1: {
      mesh_smoke: [
        { time: 0, vertices: [0, 0, 0, 0, 0, 0, 0, 0] },
        { time: 0.5, vertices: [0, 0, 1, 1, 0, 0, 0, 0] },
      ],
    },
    _0001_anniu2: {
      weighted_mesh_smoke: [{ time: 0, offset: 2, vertices: [1, 1] }],
    },
  },
};
runtimeSource.animations.animation.slots = {
  _0000_anniu1: {
    color: [{ time: 0, color: 'ffffffff', curve: 'stepped' }, { time: 0.5, color: 'ff0000ff' }],
    attachment: [{ time: 0, name: '_0000_anniu1' }, { time: 0.5, name: null }],
  },
};
runtimeSource.animations.animation.draworder = [
  { time: 0, offsets: [{ slot: '_0000_anniu1', offset: -1 }] },
  { time: 0.5, offsets: [] },
];
runtimeSource.animations.animation.events = [
  { time: 0.25, name: 'footstep', int: 3, float: 1.25, string: 'left' },
];
const converted = convertSpine21JsonTo38(runtimeSource);
assert.equal(converted.ok, true, JSON.stringify(converted.losses));
const atlasText = "\nanniu.png\nsize: 216,161\nformat: RGBA8888\nfilter: Linear,Linear\nrepeat: none\n_0000_anniu1\n  rotate: false\n  xy: 2, 55\n  size: 206, 48\n  orig: 206, 48\n  offset: 0, 0\n  index: -1\n_0001_anniu2\n  rotate: false\n  xy: 2, 2\n  size: 165, 51\n  orig: 165, 51\n  offset: 0, 0\n  index: -1\n_0002_anniu3\n  rotate: false\n  xy: 2, 105\n  size: 212, 54\n  orig: 212, 54\n  offset: 0, 0\n  index: -1\n";
const texture = Buffer.from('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', 'base64');
const runtime = readFileSync(new URL('../public/vendor-spine-player-3.8.js', import.meta.url));
const stylesheet = readFileSync(new URL('../public/vendor-spine-player-3.8.css', import.meta.url));

test('real anniu 2.1.27 conversion loads in Spine 3.8, exposes all clips and renders changing pixels', { timeout: 45000 }, async () => {
  const server = createServer((request, response) => {
    const pathname = new URL(request.url, 'http://127.0.0.1').pathname;
    if (pathname === '/') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(`<!doctype html><html><head><link rel="stylesheet" href="/runtime.css"></head><body><div id="player" style="width:800px;height:600px"></div><script src="/runtime.js"></script><script>
        window.__load = { status: 'pending' };
        try {
          if (typeof spine === 'undefined' || typeof spine.SpinePlayer !== 'function') throw new Error('spine.SpinePlayer runtime export is unavailable');
          window.__spinePlayer = new spine.SpinePlayer('player', {
          jsonUrl: '/anniu.json',
          atlasUrl: '/anniu.atlas',
          animation: 'animation',
          loop: true,
          showControls: false,
          showLoading: false,
          alpha: true,
          preserveDrawingBuffer: true,
          backgroundColor: '00000000',
          success: function(player) {
            window.__spinePlayer = player;
            window.__load = {
              status: 'ready',
              names: player.skeleton.data.animations.map(function(item) { return item.name; })
            };
          },
          error: function(error) {
            window.__load = { status: 'error', error: String(error && error.message || error) };
          }
          });
        } catch (error) {
          window.__load = { status: 'error', error: String(error && error.message || error) };
        }
      </script></body></html>`);
      return;
    }
    if (pathname === '/runtime.js') {
      response.writeHead(200, { 'content-type': 'text/javascript' }); response.end(runtime); return;
    }
    if (pathname === '/runtime.css') {
      response.writeHead(200, { 'content-type': 'text/css' }); response.end(stylesheet); return;
    }
    if (pathname === '/anniu.json') {
      response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify(converted.data)); return;
    }
    if (pathname === '/anniu.atlas') {
      response.writeHead(200, { 'content-type': 'text/plain' }); response.end(atlasText); return;
    }
    if (pathname === '/anniu.png') {
      response.writeHead(200, { 'content-type': 'image/png' }); response.end(texture); return;
    }
    response.writeHead(404); response.end('not found');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
    const browserErrors = [];
    page.on('pageerror', (error) => browserErrors.push(String(error)));
    page.on('console', (message) => { if (message.type() === 'error') browserErrors.push(message.text()); });
    await page.goto('http://127.0.0.1:' + address.port + '/', { waitUntil: 'load' });
    await page.waitForFunction(() => window.__load && window.__load.status !== 'pending', null, { timeout: 12000 }).catch(() => {});
    const loaded = await page.evaluate(() => window.__load);
    assert.equal(loaded.status, 'ready', (loaded.error || 'Spine runtime did not load') + '; browser errors: ' + JSON.stringify(browserErrors));
    assert.deepEqual(loaded.names, ['animation', 'animation2', 'animation3']);
    const timelineChecks = await page.evaluate(() => {
      const data = window.__spinePlayer.skeleton.data;
      const animation = data.findAnimation('animation');
      const types = animation.timelines.map((timeline) => timeline.constructor.name);
      return {
        hasSlotColor: types.some((name) => name === 'ColorTimeline'),
        hasAttachment: types.some((name) => name === 'AttachmentTimeline'),
        hasDrawOrder: types.some((name) => name === 'DrawOrderTimeline'),
        hasEvent: types.some((name) => name === 'EventTimeline'),\n        hasDeform: types.some((name) => name === 'DeformTimeline'),
        eventDefinition: data.findEvent('footstep')?.stringValue,
      };
    });
    assert.deepEqual(timelineChecks, {
      hasSlotColor: true, hasAttachment: true, hasDrawOrder: true,
      hasEvent: true, hasDeform: true, eventDefinition: 'step',
    }, 'Spine 3.8 must parse slot, draw-order and event timelines');
    const meshChecks = await page.evaluate(() => {
      const skin = window.__spinePlayer.skeleton.data.findSkin('default');
      const slots = window.__spinePlayer.skeleton.data.slots;
      const plainSlot = slots.findIndex((slot) => slot.name === '_0000_anniu1');
      const weightedSlot = slots.findIndex((slot) => slot.name === '_0001_anniu2');
      const plain = skin.getAttachment(plainSlot, 'mesh_smoke');
      const weighted = skin.getAttachment(weightedSlot, 'weighted_mesh_smoke');
      return {
        plain: !!plain && plain.worldVerticesLength === 8 && !plain.bones,
        weighted: !!weighted && weighted.worldVerticesLength === 6 && Array.isArray(weighted.bones) && weighted.bones.length > 0,
      };
    });
    assert.deepEqual(meshChecks, { plain: true, weighted: true }, 'Spine 3.8 must parse both unweighted and weighted legacy mesh attachments');

    await page.waitForTimeout(250);
    const canvasLocator = page.locator('#player canvas');
    const canvasShot = await canvasLocator.screenshot();
    const visiblePixels = await page.evaluate(async (imageBase64) => {
      const image = new Image();
      image.src = 'data:image/png;base64,' + imageBase64;
      await image.decode();
      const probe = document.createElement('canvas');
      probe.width = image.width;
      probe.height = image.height;
      const context = probe.getContext('2d');
      context.drawImage(image, 0, 0);
      const pixels = context.getImageData(0, 0, probe.width, probe.height).data;
      let count = 0;
      for (let i = 3; i < pixels.length; i += 4) if (pixels[i] > 0) count++;
      return count;
    }, canvasShot.toString('base64'));
    const diagnostics = await page.evaluate(() => ({
      canvas: { width: document.querySelector('#player canvas')?.width, height: document.querySelector('#player canvas')?.height },
      slots: window.__spinePlayer.skeleton.slots.map((slot) => ({
        name: slot.data.name,
        attachment: slot.attachment ? slot.attachment.name : null,
      })),
    }));
    assert.ok(visiblePixels > 0, 'runtime canvas must contain rendered texture pixels; ' + JSON.stringify(diagnostics));

    await page.waitForTimeout(180);
    const frameA = await canvasLocator.screenshot();
    await page.waitForTimeout(220);
    const frameB = await canvasLocator.screenshot();
    assert.notDeepEqual(frameA, frameB, 'animation must produce pixel changes over time');

    for (const name of ['animation2', 'animation3']) {
      const selected = await page.evaluate((animationName) => {
        window.__spinePlayer.setAnimation(animationName, true);
        return window.__spinePlayer.skeleton.data.findAnimation(animationName)?.name || '';
      }, name);
      assert.equal(selected, name, 'clip must be selectable: ' + name);
    }
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
