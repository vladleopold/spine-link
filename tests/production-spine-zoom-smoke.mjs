import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createProductionSmokeMetricsResponse } from "../scripts/lib/production-smoke-metrics.mjs";

const site = process.env.SITE || "https://spine-link.vercel.app";
const previewPath = process.env.PREVIEW_PATH || "/p/wolf-2026-11-20T05-12-56-813Z";
const requestedAnimation = process.env.PREVIEW_ANIMATION || "blow_loop_landscape";
const previewUrl = site + previewPath + "?animation=" + encodeURIComponent(requestedAnimation);
const expectsAutoSkin = requestedAnimation === "__SPINE_AUTO__";
const browser = await chromium.launch({
  headless: true,
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-webgl"],
});

try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 780 } });
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(String(error)));

  // Metrics are isolated. The preview source is otherwise the real production HTML/JS.
  await page.route("**/api/github-upload", async route => {
    let payload = {};
    try { payload = JSON.parse(route.request().postData() || "{}"); } catch {}
    const mocked = createProductionSmokeMetricsResponse(payload);
    if (!mocked) return route.continue();
    await route.fulfill({
      status: mocked.status,
      contentType: "application/json",
      body: JSON.stringify(mocked.body),
    });
  });

  // Add a read-only probe inside the preview's own script scope. The player
  // intentionally keeps its runtime variables private to that script.
  await page.route("**" + previewPath + "*", async route => {
    const response = await route.fetch();
    const html = await response.text();
    const marker = '    </script>\n    <script>window.SpineLinkMetricsConfig';
    assert.ok(html.includes(marker), "Could not locate the end of the public preview runtime script");
    const probe = `      window.__spineZoomSmoke = {
        focusAt(clientX, clientY) {
          return zoomFocusAt(clientX, clientY);
        },
        state() {
          const v = player?.currentViewport;
          const b = baseViewport.value;
          return {
            playerReady,
            playerExists: Boolean(player),
            zoom: currentZoom.value,
            viewport: v ? {x:v.x,y:v.y,width:v.width,height:v.height} : null,
            baseViewport: b ? {x:b.x,y:b.y,width:b.width,height:b.height} : null,
            fitExcludedSlots: (document.getElementById('player')?.dataset.previewFitExcludedSlots || '').split('|').filter(Boolean),
            fitExcludedCount: Number(document.getElementById('player')?.dataset.previewFitExcludedCount || 0),
            fitOutlierStats: (() => { try { return JSON.parse(document.getElementById('player')?.dataset.previewFitOutlierStats || '{}'); } catch { return {}; } })(),
          };
        },
        frameBounds(steps = 60) {
          const p = player;
          const skeleton = p?.skeleton;
          const animationName = typeof activeAnimation.name === 'string' ? activeAnimation.name.trim() : '';
          if (!skeleton?.data || !animationName) return { error: 'missing-skeleton-or-animation', animationName };
          const animation = skeleton.data.findAnimation(animationName);
          if (!animation) return { error: 'animation-not-found', animationName };
          const ns = window.spine || {};
          const blend = ns.MixBlend?.setup ?? 0;
          const direction = ns.MixDirection?.mixIn ?? 0;
          const makeVector = () => {
            const vector = ns.Vector2 ? new ns.Vector2() : { x: 0, y: 0 };
            if (typeof vector.set !== 'function') vector.set = function (x, y) { this.x = x; this.y = y; };
            return vector;
          };
          const duration = Number(animation.duration) || 0;
          const frames = [];
          const scratch = [0, 0];
          for (let i = 0; i <= steps; i++) {
            const time = duration > 0 ? duration * i / steps : 0;
            try {
              skeleton.setToSetupPose();
              animation.apply(skeleton, time, time, false, [], 1, blend, direction);
              skeleton.updateWorldTransform(window.spine?.Physics?.none ?? 0);
              const offset = makeVector(), size = makeVector();
              skeleton.getBounds(offset, size, scratch);
              if ([offset.x, offset.y, size.x, size.y].every(Number.isFinite) && size.x > 0 && size.y > 0) {
                frames.push({ index:i, time, x:offset.x, y:offset.y, width:size.x, height:size.y, area:size.x*size.y });
              }
            } catch (error) {
              // Keep one bad pose from hiding the rest of the frame distribution.
            }
          }
          try {
            skeleton.setToSetupPose();
            p.animationState?.apply?.(skeleton);
            skeleton.updateWorldTransform(window.spine?.Physics?.none ?? 0);
          } catch (error) {}
          const sorted = [...frames].sort((a, b) => a.area - b.area);
          const at = percentile => sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * percentile))] || null;
          return {
            animationName, duration, sampleCount:frames.length,
            min:at(0), median:at(0.5), p90:at(0.9), p95:at(0.95), max:at(1),
            largestFrames:sorted.slice(-5).reverse(),
          };
        },
        slotBounds() {
          const p = player;
          const skeleton = p?.skeleton;
          if (!skeleton?.slots?.length) return { error: 'missing-runtime-slots' };
          const original = skeleton.slots.map(slot => slot.attachment);
          const rows = [];
          const scratch = [0, 0];
          const makeVector = () => {
            const ns = window.spine || {};
            const vector = ns.Vector2 ? new ns.Vector2() : { x: 0, y: 0 };
            if (typeof vector.set !== 'function') vector.set = function (x, y) { this.x = x; this.y = y; };
            return vector;
          };
          for (let i = 0; i < skeleton.slots.length; i++) {
            const attachment = original[i];
            if (!attachment) continue;
            for (let j = 0; j < skeleton.slots.length; j++) skeleton.slots[j].attachment = j === i ? attachment : null;
            try {
              const offset = makeVector(), size = makeVector();
              skeleton.getBounds(offset, size, scratch);
              if ([offset.x, offset.y, size.x, size.y].every(Number.isFinite) && size.x > 0 && size.y > 0) {
                const slot = skeleton.slots[i];
                rows.push({
                  slot: slot.data?.name || '',
                  attachment: attachment.name || '',
                  type: attachment.constructor?.name || '',
                  bone: slot.bone?.data?.name || '',
                  x: offset.x, y: offset.y, width: size.x, height: size.y,
                  area: size.x * size.y,
                  alpha: Number(slot.color?.a ?? 1),
                  boneScaleX: Number(slot.bone?.worldScaleX ?? slot.bone?.scaleX ?? 1),
                  boneScaleY: Number(slot.bone?.worldScaleY ?? slot.bone?.scaleY ?? 1),
                });
              }
            } catch (error) {}
          }
          for (let i = 0; i < skeleton.slots.length; i++) skeleton.slots[i].attachment = original[i];
          try {
            p.animationState?.apply?.(skeleton);
            skeleton.updateWorldTransform(window.spine?.Physics?.none ?? 0);
          } catch (error) {}
          const byArea = [...rows].sort((a, b) => b.area - a.area);
          const byCenter = [...rows].sort((a, b) =>
            Math.hypot(b.x + b.width / 2, b.y + b.height / 2) -
            Math.hypot(a.x + a.width / 2, a.y + a.height / 2)
          );
          const root = skeleton.bones?.[0];
          const minX = rows.length ? Math.min(...rows.map(row => row.x)) : null;
          const minY = rows.length ? Math.min(...rows.map(row => row.y)) : null;
          const maxX = rows.length ? Math.max(...rows.map(row => row.x + row.width)) : null;
          const maxY = rows.length ? Math.max(...rows.map(row => row.y + row.height)) : null;
          return {
            skeletonScale: { x:skeleton.scaleX, y:skeleton.scaleY, xPos:skeleton.x, yPos:skeleton.y },
            rootBone: root ? {
              name:root.data?.name || '', x:root.x, y:root.y, worldX:root.worldX, worldY:root.worldY,
              scaleX:root.scaleX, scaleY:root.scaleY, worldScaleX:root.worldScaleX, worldScaleY:root.worldScaleY
            } : null,
            attachedSlotCount: rows.length,
            union: rows.length ? {x:minX,y:minY,width:maxX-minX,height:maxY-minY} : null,
            largestAttachments: byArea.slice(0, 12),
            farthestAttachments: byCenter.slice(0, 12),
          };
        }
      };
`;
    await route.fulfill({ response, body: html.replace(marker, probe + marker) });
  });

  const response = await page.goto(previewUrl, { waitUntil: "domcontentloaded", timeout: 60000 });
  assert.equal(response?.status(), 200, "Spine preview HTTP status");
  await page.waitForFunction(() => {
    const element = document.querySelector("#player");
    return element && ["ready", "blocked"].includes(element.dataset.previewStatus || "");
  }, null, { timeout: 60000 });
  await page.waitForTimeout(1200); // allow the initial measured-fit pass to settle
  try {
    await page.waitForFunction(() => {
      const state = window.__spineZoomSmoke?.state?.();
      return state?.playerReady && state?.playerExists && state?.viewport && state?.baseViewport;
    }, null, { timeout: 60000 });
  } catch (error) {
    const state = await page.evaluate(() => window.__spineZoomSmoke?.state?.() || null);
    throw new Error("Spine player did not become ready for zoom interaction: " +
      JSON.stringify(state) + "; " + String(error));
  }
  const readyState = await page.evaluate(() => window.__spineZoomSmoke.state());
  console.log("PRODUCTION_ZOOM_PLAYER_READY", JSON.stringify(readyState));

  const info = await page.evaluate(() => {
    const config = JSON.parse(document.querySelector("#spine-preview-config")?.textContent || "{}");
    const element = document.querySelector("#player");
    return {
      setCount: config.sets?.length || 0,
      status: element?.dataset.previewStatus || "",
      animation: element?.dataset.previewAnimation || "",
      runtimeAnimationCount: Number(element?.dataset.previewRuntimeAnimationCount || 0),
      runtimeSkin: element?.dataset.previewRuntimeSkin || "",
      skinFallback: element?.dataset.previewSkinFallback || "",
      canvasCount: document.querySelectorAll("#player canvas").length,
      error: element?.dataset.previewError || "",
    };
  });
  assert.ok(info.setCount > 0, "Preview must contain a Spine skeleton set");
  assert.equal(info.status, "ready", "Spine Runtime must initialize: " + JSON.stringify(info));
  if (expectsAutoSkin) {
    assert.ok(info.animation, "Binary preview must auto-select a real runtime animation: " + JSON.stringify(info));
    assert.ok(info.runtimeAnimationCount > 0, "Binary preview must expose runtime animations: " + JSON.stringify(info));
    assert.equal(info.skinFallback, "populated-runtime-skin",
      "Binary preview must select a populated runtime skin: " + JSON.stringify(info));
    assert.ok(info.runtimeSkin, "Binary preview must expose the chosen runtime skin: " + JSON.stringify(info));
  } else {
    assert.equal(info.animation, requestedAnimation, "Requested animation must start");
  }
  assert.ok(info.canvasCount > 0, "Spine canvas must be present");

  const framing = await page.evaluate(() => {
    const viewport = player?.currentViewport;
    const bounds = measuredAnimationBounds(player);
    if (!viewport || !bounds || !(viewport.width > 0) || !(viewport.height > 0)) return null;
    return {
      viewport:{width:viewport.width,height:viewport.height},
      bounds:{width:bounds.width,height:bounds.height},
      coverage:Math.max(
        bounds.width / Math.max(0.0001, viewport.width),
        bounds.height / Math.max(0.0001, viewport.height)
      ),
    };
  });
  if (expectsAutoSkin) {
    assert.ok(framing && framing.coverage >= 0.72 && framing.coverage <= 0.97,
      "Spine 4.1.11 binary animation must be auto-fitted without clipping: " + JSON.stringify(framing));
  }

  if (expectsAutoSkin) {
    const distribution = await page.evaluate(() => window.__spineZoomSmoke.frameBounds());
    console.log("PRODUCTION_ZOOM_FRAME_BOUNDS", JSON.stringify(distribution));
    const slots = await page.evaluate(() => window.__spineZoomSmoke.slotBounds());
    console.log("PRODUCTION_ZOOM_SLOT_BOUNDS", JSON.stringify(slots));
    const fitState = await page.evaluate(() => window.__spineZoomSmoke.state());
    console.log("PRODUCTION_ZOOM_FIT_OUTLIERS", JSON.stringify({
      excludedSlots: fitState.fitExcludedSlots,
      excludedCount: fitState.fitExcludedCount,
      stats: fitState.fitOutlierStats,
    }));
    if ((process.env.PREVIEW_PATH || "").includes("Spine-animation-2026-11-18T16-53-44-355Z")) {
      assert.ok(fitState.fitExcludedSlots.some(name => name.startsWith("ID2_BG_front")),
        "the oversized ID2_BG_front mesh must be excluded from viewport fitting: " + JSON.stringify(fitState));
    }
  }

  const result = await page.evaluate(async () => {
    const waitFrames = () => new Promise(resolve =>
      requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const readState = () => window.__spineZoomSmoke.state();
    const playerElement = document.querySelector("#player");
    if (!playerElement) throw new Error("Spine player element is unavailable");

    const canvasElement = playerElement.querySelector("canvas");
    const bounds = (canvasElement || playerElement).getBoundingClientRect();
    const clientX = bounds.left + bounds.width * 0.29;
    const clientY = bounds.top + bounds.height * 0.36;
    const focus = window.__spineZoomSmoke.focusAt(clientX, clientY);
    const initial = readState();
    const anchor = state => ({
      x: state.viewport.x + state.viewport.width * focus.x,
      y: state.viewport.y + state.viewport.height * (1 - focus.y),
    });
    const anchorBefore = anchor(initial);

    playerElement.dispatchEvent(new WheelEvent("wheel", {
      deltaY: -80, deltaMode: WheelEvent.DOM_DELTA_PIXEL,
      clientX, clientY, bubbles: true, cancelable: true,
    }));
    const afterWheel = readState();
    const firstWheelZoom = afterWheel.zoom;
    const wheelAnchorError = Math.hypot(
      anchor(afterWheel).x - anchorBefore.x,
      anchor(afterWheel).y - anchorBefore.y,
    );
    const wheelAnchorErrorPixels = Math.hypot(
      (anchor(afterWheel).x - anchorBefore.x) / Math.max(0.0001, initial.viewport.width) * bounds.width,
      (anchor(afterWheel).y - anchorBefore.y) / Math.max(0.0001, initial.viewport.height) * bounds.height,
    );
    await waitFrames();

    let maxSteps = 0;
    while (readState().zoom < 9.999 && maxSteps < 20) {
      playerElement.dispatchEvent(new WheelEvent("wheel", {
        deltaY: -240, deltaMode: WheelEvent.DOM_DELTA_PIXEL,
        clientX, clientY, bubbles: true, cancelable: true,
      }));
      await waitFrames();
      maxSteps += 1;
    }
    const maxZoom = readState().zoom;

    const beforePan = readState().viewport;
    playerElement.dispatchEvent(new MouseEvent("mousedown", {
      button: 0, clientX, clientY, bubbles: true, cancelable: true,
    }));
    window.dispatchEvent(new MouseEvent("mousemove", {
      clientX: clientX + 48, clientY: clientY + 27, bubbles: true, cancelable: true,
    }));
    window.dispatchEvent(new MouseEvent("mouseup", {
      button: 0, clientX: clientX + 48, clientY: clientY + 27, bubbles: true, cancelable: true,
    }));
    await waitFrames();
    const afterPan = readState().viewport;

    let minSteps = 0;
    while (readState().zoom > 0.1001 && minSteps < 30) {
      playerElement.dispatchEvent(new WheelEvent("wheel", {
        deltaY: 240, deltaMode: WheelEvent.DOM_DELTA_PIXEL,
        clientX, clientY, bubbles: true, cancelable: true,
      }));
      await waitFrames();
      minSteps += 1;
    }
    const minZoom = readState().zoom;

    const touchStart = [
      { identifier: 31, x: bounds.left + bounds.width * 0.32, y: bounds.top + bounds.height * 0.42 },
      { identifier: 32, x: bounds.left + bounds.width * 0.42, y: bounds.top + bounds.height * 0.42 },
    ];
    const touchEnd = [
      { identifier: 31, x: bounds.left + bounds.width * 0.27, y: bounds.top + bounds.height * 0.42 },
      { identifier: 32, x: bounds.left + bounds.width * 0.47, y: bounds.top + bounds.height * 0.42 },
    ];
    const dispatchTouches = (type, points, ended = false) => {
      const touches = points.map(point => new Touch({
        identifier: point.identifier, target: playerElement,
        clientX: point.x, clientY: point.y, screenX: point.x, screenY: point.y,
      }));
      playerElement.dispatchEvent(new TouchEvent(type, {
        touches: ended ? [] : touches,
        targetTouches: ended ? [] : touches,
        changedTouches: touches,
        bubbles: true, cancelable: true,
      }));
    };
    const midpoint = {
      x: (touchStart[0].x + touchStart[1].x) / 2,
      y: (touchStart[0].y + touchStart[1].y) / 2,
    };
    // Match the production player's canvas-relative focus mapping; the outer
    // #player wrapper can include padding and is not the viewport coordinate space.
    const pinchFocus = window.__spineZoomSmoke.focusAt(midpoint.x, midpoint.y);
    const beforePinch = readState().viewport;
    const pinchAnchorBefore = {
      x: beforePinch.x + beforePinch.width * pinchFocus.x,
      y: beforePinch.y + beforePinch.height * (1 - pinchFocus.y),
    };
    dispatchTouches("touchstart", touchStart);
    dispatchTouches("touchmove", touchEnd);
    await waitFrames();
    const afterPinch = readState();
    const pinchAnchorAfter = {
      x: afterPinch.viewport.x + afterPinch.viewport.width * pinchFocus.x,
      y: afterPinch.viewport.y + afterPinch.viewport.height * (1 - pinchFocus.y),
    };
    const pinchAnchorError = Math.hypot(
      pinchAnchorAfter.x - pinchAnchorBefore.x,
      pinchAnchorAfter.y - pinchAnchorBefore.y,
    );
    // Compare anchoring in visible pixels instead of absolute world units:
    // large Spine scenes can have very large world coordinates, where harmless
    // float rounding looks numerically large but is far below a screen pixel.
    const pinchAnchorErrorPixels = Math.hypot(
      (pinchAnchorAfter.x - pinchAnchorBefore.x) / Math.max(0.0001, beforePinch.width) * bounds.width,
      (pinchAnchorAfter.y - pinchAnchorBefore.y) / Math.max(0.0001, beforePinch.height) * bounds.height,
    );
    dispatchTouches("touchend", touchEnd, true);

    return {
      initialZoom: initial.zoom,
      firstWheelZoom,
      wheelAnchorError,
      wheelAnchorErrorPixels,
      focus,
      beforeWheel: initial.viewport,
      afterWheel: afterWheel.viewport,
      maxZoom,
      panDelta: { x: afterPan.x - beforePan.x, y: afterPan.y - beforePan.y },
      minZoom,
      pinchZoom: afterPinch.zoom,
      pinchAnchorError,
      pinchAnchorErrorPixels,
      maxSteps,
      minSteps,
    };
  });

  assert.ok(result.firstWheelZoom > result.initialZoom,
    "Mouse wheel must zoom in: " + JSON.stringify(result));
  assert.ok(result.wheelAnchorErrorPixels < 0.5,
    "Wheel zoom must keep the point under the cursor within half a screen pixel: " + JSON.stringify(result));
  assert.ok(result.maxZoom >= 9.999 && result.maxZoom <= 10,
    "Zoom must reach but never exceed 1000%: " + JSON.stringify(result));
  assert.ok(Math.abs(result.panDelta.x) > 0.000001 || Math.abs(result.panDelta.y) > 0.000001,
    "Mouse drag must pan the Spine viewport: " + JSON.stringify(result));
  assert.ok(result.minZoom >= 0.1 && result.minZoom <= 0.1001,
    "Zoom must stop at 10%: " + JSON.stringify(result));
  assert.ok(result.pinchZoom > result.minZoom,
    "Two-finger pinch must zoom in: " + JSON.stringify(result));
  assert.ok(result.pinchAnchorErrorPixels < 0.5,
    "Pinch zoom must keep the point beneath the finger midpoint within half a screen pixel: " + JSON.stringify(result));
  assert.deepEqual(pageErrors, [], "Production preview JavaScript errors");

  console.log("PASS PRODUCTION SMART ZOOM / PAN / PINCH", JSON.stringify({ info, result }));
  await page.close();
} finally {
  await browser.close();
}
