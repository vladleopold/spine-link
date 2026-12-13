import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createProductionSmokeMetricsResponse } from "../scripts/lib/production-smoke-metrics.mjs";

const site = process.env.SITE || "https://spine-link.vercel.app";
const previewUrl = site + "/p/wolf-2026-11-20T05-12-56-813Z?animation=blow_loop_landscape";

async function gotoWithRetry(page, url) {
  let lastError = "";
  for (let attempt = 0; attempt < 6; attempt += 1) {
    try {
      const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
      if (response?.status() === 200) return response;
      lastError = "HTTP " + (response?.status() || 0);
    } catch (error) {
      lastError = String(error);
    }
    if (attempt < 5) await page.waitForTimeout(Math.min(8000, 1000 * (2 ** attempt)));
  }
  throw new Error("Production Spine preview unavailable: " + lastError);
}

const browser = await chromium.launch({
  headless: true,
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-webgl"],
});

try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 780 } });
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(String(error)));

  // Isolate the read-only preview test from analytics writes.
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

  const response = await gotoWithRetry(page, previewUrl);
  assert.equal(response?.status(), 200, "Spine preview HTTP status");
  await page.waitForFunction(() => {
    const element = document.querySelector("#player");
    return element && ["ready", "blocked"].includes(element.dataset.previewStatus || "");
  }, null, { timeout: 60000 });

  const info = await page.evaluate(() => {
    const config = JSON.parse(document.querySelector("#spine-preview-config")?.textContent || "{}");
    const element = document.querySelector("#player");
    return {
      setCount: config.sets?.length || 0,
      status: element?.dataset.previewStatus || "",
      animation: element?.dataset.previewAnimation || "",
      canvasCount: document.querySelectorAll("#player canvas").length,
      error: element?.dataset.previewError || "",
    };
  });
  assert.ok(info.setCount > 0, "Preview must contain a Spine skeleton set");
  assert.equal(info.status, "ready", "Spine Runtime must initialize: " + JSON.stringify(info));
  assert.equal(info.animation, "blow_loop_landscape", "Requested animation must start");
  assert.ok(info.canvasCount > 0, "Spine canvas must be present");

  const result = await page.evaluate(async () => {
    const waitFrames = () => new Promise(resolve =>
      requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const readViewport = () => {
      const v = player?.currentViewport;
      if (!v) throw new Error("Spine currentViewport is unavailable");
      return { x: v.x, y: v.y, width: v.width, height: v.height };
    };
    if (!player || !playerElement || !baseViewport.value) {
      throw new Error("Spine zoom runtime state is unavailable");
    }

    const rect = playerElement.getBoundingClientRect();
    const clientX = rect.left + rect.width * 0.29;
    const clientY = rect.top + rect.height * 0.36;
    const focus = {
      x: (clientX - rect.left) / Math.max(1, rect.width),
      y: (clientY - rect.top) / Math.max(1, rect.height),
    };

    const initialZoom = currentZoom.value;
    const beforeWheel = readViewport();
    const anchorBefore = {
      x: beforeWheel.x + beforeWheel.width * focus.x,
      y: beforeWheel.y + beforeWheel.height * (1 - focus.y),
    };
    playerElement.dispatchEvent(new WheelEvent("wheel", {
      deltaY: -80,
      deltaMode: WheelEvent.DOM_DELTA_PIXEL,
      clientX,
      clientY,
      bubbles: true,
      cancelable: true,
    }));
    // The handler updates currentViewport synchronously. Measure its anchor
    // before Spine's next animation frame can auto-refit moving animation bounds.
    const afterWheel = readViewport();
    const firstWheelZoom = currentZoom.value;
    await waitFrames();
    const anchorAfter = {
      x: afterWheel.x + afterWheel.width * focus.x,
      y: afterWheel.y + afterWheel.height * (1 - focus.y),
    };
    const wheelAnchorError = Math.hypot(
      anchorAfter.x - anchorBefore.x,
      anchorAfter.y - anchorBefore.y,
    );

    let maxSteps = 0;
    while (currentZoom.value < 9.999 && maxSteps < 20) {
      playerElement.dispatchEvent(new WheelEvent("wheel", {
        deltaY: -240,
        deltaMode: WheelEvent.DOM_DELTA_PIXEL,
        clientX,
        clientY,
        bubbles: true,
        cancelable: true,
      }));
      await waitFrames();
      maxSteps += 1;
    }
    const maxZoom = currentZoom.value;

    const beforePan = readViewport();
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
    const afterPan = readViewport();

    let minSteps = 0;
    while (currentZoom.value > 0.1001 && minSteps < 30) {
      playerElement.dispatchEvent(new WheelEvent("wheel", {
        deltaY: 240,
        deltaMode: WheelEvent.DOM_DELTA_PIXEL,
        clientX,
        clientY,
        bubbles: true,
        cancelable: true,
      }));
      await waitFrames();
      minSteps += 1;
    }
    const minZoom = currentZoom.value;

    const touchStart = [
      { identifier: 31, x: rect.left + rect.width * 0.32, y: rect.top + rect.height * 0.42 },
      { identifier: 32, x: rect.left + rect.width * 0.42, y: rect.top + rect.height * 0.42 },
    ];
    const touchEnd = [
      { identifier: 31, x: rect.left + rect.width * 0.27, y: rect.top + rect.height * 0.42 },
      { identifier: 32, x: rect.left + rect.width * 0.47, y: rect.top + rect.height * 0.42 },
    ];
    const dispatchTouches = (type, points, ended = false) => {
      const touches = points.map(point => new Touch({
        identifier: point.identifier,
        target: playerElement,
        clientX: point.x,
        clientY: point.y,
        screenX: point.x,
        screenY: point.y,
      }));
      playerElement.dispatchEvent(new TouchEvent(type, {
        touches: ended ? [] : touches,
        targetTouches: ended ? [] : touches,
        changedTouches: touches,
        bubbles: true,
        cancelable: true,
      }));
    };
    const midpoint = {
      x: (touchStart[0].x + touchStart[1].x) / 2,
      y: (touchStart[0].y + touchStart[1].y) / 2,
    };
    const pinchFocus = {
      x: (midpoint.x - rect.left) / Math.max(1, rect.width),
      y: (midpoint.y - rect.top) / Math.max(1, rect.height),
    };
    const beforePinch = readViewport();
    const pinchAnchorBefore = {
      x: beforePinch.x + beforePinch.width * pinchFocus.x,
      y: beforePinch.y + beforePinch.height * (1 - pinchFocus.y),
    };
    dispatchTouches("touchstart", touchStart);
    dispatchTouches("touchmove", touchEnd);
    // As with wheel zoom, sample the synchronous viewport update before drawFrame.
    const afterPinch = readViewport();
    await waitFrames();
    const pinchAnchorAfter = {
      x: afterPinch.x + afterPinch.width * pinchFocus.x,
      y: afterPinch.y + afterPinch.height * (1 - pinchFocus.y),
    };
    const pinchAnchorError = Math.hypot(
      pinchAnchorAfter.x - pinchAnchorBefore.x,
      pinchAnchorAfter.y - pinchAnchorBefore.y,
    );
    dispatchTouches("touchend", touchEnd, true);

    return {
      initialZoom,
      firstWheelZoom,
      wheelAnchorError,
      maxZoom,
      panDelta: { x: afterPan.x - beforePan.x, y: afterPan.y - beforePan.y },
      minZoom,
      pinchZoom: currentZoom.value,
      pinchAnchorError,
      maxSteps,
      minSteps,
    };
  });

  assert.ok(result.firstWheelZoom > result.initialZoom,
    "Mouse wheel must zoom in: " + JSON.stringify(result));
  assert.ok(result.wheelAnchorError < 0.000001,
    "Wheel zoom must keep the point under the cursor fixed: " + JSON.stringify(result));
  assert.ok(result.maxZoom >= 9.999 && result.maxZoom <= 10,
    "Zoom must reach but never exceed 1000%: " + JSON.stringify(result));
  assert.ok(Math.abs(result.panDelta.x) > 0.000001 || Math.abs(result.panDelta.y) > 0.000001,
    "Mouse drag must pan the Spine viewport: " + JSON.stringify(result));
  assert.ok(result.minZoom >= 0.1 && result.minZoom <= 0.1001,
    "Zoom must stop at 10%: " + JSON.stringify(result));
  assert.ok(result.pinchZoom > result.minZoom,
    "Two-finger pinch must zoom in: " + JSON.stringify(result));
  assert.ok(result.pinchAnchorError < 0.000001,
    "Pinch zoom must keep the point between fingers fixed: " + JSON.stringify(result));
  assert.deepEqual(pageErrors, [], "Production preview JavaScript errors");

  console.log("PASS PRODUCTION SMART ZOOM / PAN / PINCH", JSON.stringify({ info, result }));
  await page.close();
} finally {
  await browser.close();
}
