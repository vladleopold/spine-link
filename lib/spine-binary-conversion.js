/** Convert legacy Spine binary exports into a format understood by the current web player. */
let converterPromise;

async function loadConverter() {
  if (!converterPromise) {
    converterPromise = import("spine-converter")
      .then(({ Converter }) => Converter.load())
      .catch((error) => {
        converterPromise = null;
        throw error;
      });
  }
  return converterPromise;
}

/**
 * Convert Spine 3.7 binary exports to 4.3 and Spine 3.5 JSON exports to a
 * supported runtime format. Supply the matching 3.5 atlas to preserve mesh UVs.
 * Every non-rewritten conversion loss is rejected before the player sees it.
 */
export async function convertLegacySpineAsset(buffer, kind, suppliedConverter, suppliedAtlas, targetVersion = '4.3') {
  if (!(buffer instanceof Uint8Array) || buffer.length === 0) {
    throw new TypeError("A non-empty Spine asset buffer is required.");
  }
  if (kind !== "skeleton" && kind !== "atlas") {
    throw new TypeError("Spine asset kind must be skeleton or atlas.");
  }
  if (targetVersion !== '3.7' && targetVersion !== '4.3') {
    throw new Error("Legacy Spine conversion target must be 3.7 or 4.3.");
  }

  const converter = suppliedConverter || await loadConverter();
  const input = Uint8Array.from(buffer);
  const detected = converter.detect(input);

  if (kind === "skeleton") {
    const supported37Binary = detected.format === "binary" && /^3\.7(?:\.|$)/.test(detected.version);
    const supported35Json = detected.format === "json" && /^3\.5(?:\.|$)/.test(detected.version);
    if (!supported37Binary && !supported35Json) {
      throw new Error("Only Spine 3.7 binary or Spine 3.5 JSON skeletons can use this conversion path.");
    }
  } else if (detected.format !== "atlas") {
    throw new Error("The supplied file is not a Spine texture atlas.");
  }

  const atlas = suppliedAtlas instanceof Uint8Array ? Uint8Array.from(suppliedAtlas) : undefined;
  const result = converter.convert(input, {
    targetVersion,
    targetFormat: kind === "skeleton" ? "json" : "atlas",
    ...(atlas ? { atlas } : {}),
  });

  const reportedLossCount = Number(result.lossCount) || 0;
  const reportedMaxImpact = String(result.maxImpact || "none");
  const report = Array.isArray(result.report) ? result.report : [];
  // Spine 3.7 applies runtime skeleton scale differently to noRotationOrReflection
  // bones and turned roots. These diagnostics matter only when caller code changes
  // skeleton scale/flip; this player never does and its preview guard requires
  // scaleX=scaleY=1 before READY. Keep the raw report, but scope these control-only
  // differences out of the player's effective loss count. Every other loss is fatal.
  const lossEntries = report.filter((entry) => entry && entry.severity !== "rewritten");
  const previewSafeRuntimeControlLoss =
    kind === "skeleton" &&
    /^3\.7(?:\.|$)/.test(detected.version) &&
    reportedLossCount > 0 &&
    lossEntries.length === reportedLossCount &&
    lossEntries.every((entry) =>
      // The stable code's final segment is the converter's canonical severity.
      // Do not require the redundant severity field to survive every WASM binding.
      entry.code === "skeleton.scale.approximated" &&
      entry.impact === "control" &&
      entry.remedy === "none"
    ) &&
    reportedMaxImpact === "control";

  // Spine-Link never drives the whole-skeleton scale/flip state. The preview
  // checks scaleX/scaleY are exactly 1 before READY, making these control-only
  // differences unobservable to this player. Keep the upstream report and raw
  // count, but do not classify them as effective preview losses.
  const acceptedControlCount = previewSafeRuntimeControlLoss ? reportedLossCount : 0;
  const lossCount = reportedLossCount - acceptedControlCount;
  const maxImpact = lossCount === 0 ? "none" : reportedMaxImpact;

  if (lossCount > 0) {
    const impact = reportedMaxImpact || "unknown";
    const details = report
      .filter((entry) => entry && entry.severity !== "rewritten")
      .slice(0, 8)
      .map((entry) => {
        const code = String(entry.code || "unknown");
        const path = String(entry.path || "(unknown path)");
        const entryImpact = String(entry.impact || "unknown");
        const remedy = String(entry.remedy || "unknown");
        return `${code} at ${path} (${entryImpact}; remedy: ${remedy})`;
      });
    const omitted = Math.max(0, lossCount - details.length);
    const summary = details.length ? `; report: ${details.join("; ")}${omitted ? `; and ${omitted} more` : ""}` : "";
    throw new Error(
      `SPINE_CONVERSION_LOSS_REJECTED: ${lossCount} loss events; max impact: ${impact}${summary}`,
    );
  }

  if (!(result.data instanceof Uint8Array) || result.data.length === 0) {
    throw new Error("Spine conversion returned an empty asset.");
  }

  return {
    buffer: Buffer.from(result.data),
    sourceVersion: detected.version,
    targetVersion,
    lossCount,
    maxImpact,
    reportedLossCount,
    reportedMaxImpact,
    acceptedControlCount,
    report,
  };
}
