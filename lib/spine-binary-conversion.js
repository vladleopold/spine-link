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
 * Convert Spine 3.7 binary skeletons and their atlases to Spine 4.3.
 * The official Spine 3.7 TypeScript runtime does not implement binary loading.
 * The converter reports any data it must approximate or drop.
 */
export async function convertLegacySpineAsset(buffer, kind, suppliedConverter) {
  if (!(buffer instanceof Uint8Array) || buffer.length === 0) {
    throw new TypeError("A non-empty Spine asset buffer is required.");
  }
  if (kind !== "skeleton" && kind !== "atlas") {
    throw new TypeError("Spine asset kind must be skeleton or atlas.");
  }

  const converter = suppliedConverter || await loadConverter();
  const input = Uint8Array.from(buffer);
  const detected = converter.detect(input);

  if (kind === "skeleton") {
    if (detected.format !== "binary" || !/^3\.7(?:\.|$)/.test(detected.version)) {
      throw new Error("Only Spine 3.7 binary skeletons can use this conversion path.");
    }
  } else if (detected.format !== "atlas") {
    throw new Error("The supplied file is not a Spine texture atlas.");
  }

  const result = converter.convert(input, {
    targetVersion: "4.3",
    targetFormat: kind === "skeleton" ? "json" : "atlas",
  });

  const reportedLossCount = Number(result.lossCount) || 0;
  const reportedMaxImpact = String(result.maxImpact || "none");
  const report = Array.isArray(result.report) ? result.report : [];
  // Spine 3.7 applies runtime skeleton scale to the root matrix columns; 3.8+
  // applies it to rows. The state is not serialized, so roots with rotation or
  // shear can produce control diagnostics when callers set skeleton scale/flip.
  // This player never exposes that control and rejects non-identity scale before
  // READY. Keep raw diagnostics visible, but exclude only these inapplicable
  // control-only differences from effective preview losses. Every other loss is fatal.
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
    targetVersion: "4.3",
    lossCount,
    maxImpact,
    reportedLossCount,
    reportedMaxImpact,
    acceptedControlCount,
    report,
  };
}
