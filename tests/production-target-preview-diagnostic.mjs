import { chromium } from "playwright";

const pageUrl = "https://spine-link.vercel.app/p/Spine-animation-2026-11-18T16-53-44-355Z";
const browser = await chromium.launch({
  headless: true,
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-webgl"],
});

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const network = [];
  page.on("response", async response => {
    const url = response.url();
    if (url.includes("/assets/library_02/Spine-animation-2026-11-18T16-53-44-355Z/")) {
      network.push({
        kind: "response",
        status: response.status(),
        url,
        contentType: response.headers()["content-type"] || "",
        contentLength: response.headers()["content-length"] || "",
        cache: response.headers()["x-vercel-cache"] || "",
        assetMemory: response.headers()["x-spine-link-asset-memory"] || "",
        assetHead: response.headers()["x-spine-link-asset-head"] || "",
      });
    }
  });
  page.on("requestfailed", request => {
    const url = request.url();
    if (url.includes("/assets/library_02/Spine-animation-2026-11-18T16-53-44-355Z/")) {
      network.push({ kind: "requestfailed", url, error: request.failure()?.errorText || "" });
    }
  });
  page.on("pageerror", error => network.push({ kind: "pageerror", error: String(error) }));

  const navigation = await page.goto(pageUrl, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForTimeout(7000);

  const pageState = await page.evaluate(async () => {
    const configElement = document.getElementById("spine-preview-config");
    let config = {};
    try { config = JSON.parse(configElement?.textContent || "{}"); } catch {}
    const box = document.getElementById("player");
    const sets = Array.isArray(config.sets) ? config.sets : [];
    const assets = [];
    for (const [setIndex, set] of sets.entries()) {
      for (const [kind, url] of [["skeleton", set.skeleton || set.jsonUrl || set.skelUrl], ["atlas", set.atlas || set.atlasUrl]]) {
        if (typeof url === "string" && url) assets.push({ setIndex, kind, url });
      }
      for (const url of Array.isArray(set.textures) ? set.textures : []) {
        if (typeof url === "string" && url) assets.push({ setIndex, kind: "texture", url });
      }
    }
    const unique = [...new Map(assets.map(a => [a.url, a])).values()];
    const probes = await Promise.all(unique.map(async asset => {
      try {
        const response = await fetch(asset.url, { cache: "reload" });
        const blob = await response.blob();
        const result = {
          ...asset,
          status: response.status,
          ok: response.ok,
          contentType: response.headers.get("content-type") || "",
          contentLength: response.headers.get("content-length") || "",
          blobSize: blob.size,
        };
        if (asset.kind === "texture" && response.ok) {
          try {
            const bitmap = await createImageBitmap(blob);
            result.imageWidth = bitmap.width;
            result.imageHeight = bitmap.height;
            bitmap.close();
          } catch (error) {
            result.decodeError = String(error);
          }
        }
        if (asset.kind === "atlas" && response.ok) {
          result.atlasHead = (await blob.text()).slice(0, 240);
        }
        return result;
      } catch (error) {
        return { ...asset, fetchError: String(error) };
      }
    }));
    return {
      title: document.title,
      playerStatus: box?.dataset.previewStatus || "",
      playerError: box?.dataset.previewError || "",
      playerErrorDetail: box?.dataset.previewErrorDetail || "",
      animation: box?.dataset.previewAnimation || "",
      runtimeVersion: sets[0]?.skeletonVersion || "",
      runtimeOverride: sets[0]?.runtimeVersionOverride || "",
      setCount: sets.length,
      setLabels: sets.map(s => s.label),
      selectedSkin: sets[0]?.skin || "",
      animationNames: sets[0]?.animations || [],
      assets: probes,
      visibleMessage: box?.innerText || "",
    };
  });

  console.log("TARGET PREVIEW NAVIGATION", navigation?.status() || "no-response");
  console.log("TARGET PREVIEW DIAGNOSTIC", JSON.stringify({ pageState, network }, null, 2));
} finally {
  await browser.close();
}
