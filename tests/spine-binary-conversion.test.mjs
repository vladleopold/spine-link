import test from 'node:test';
import assert from 'node:assert/strict';
import { convertLegacySpineAsset } from '../lib/spine-binary-conversion.js';

function fakeConverter(detected, result = {}) {
  let optionsSeen;
  return {
    get optionsSeen() { return optionsSeen; },
    detect() { return detected; },
    convert(_bytes, options) {
      optionsSeen = options;
      return { data: new Uint8Array([123, 125]), lossCount: 0, maxImpact: 'none', report: [], ...result };
    },
  };
}

test('converts Spine 3.7 binary skeleton data to Spine 4.3 JSON', async () => {
  const converter = fakeConverter({ format: 'binary', version: '3.7.94' });
  const result = await convertLegacySpineAsset(new Uint8Array([1, 2, 3]), 'skeleton', converter);
  assert.equal(result.sourceVersion, '3.7.94');
  assert.equal(result.targetVersion, '4.3');
  assert.deepEqual([...result.buffer], [123, 125]);
  assert.deepEqual(converter.optionsSeen, {
    targetVersion: '4.3',
    targetFormat: 'json',
  });
});

test('converts Spine 3.5 JSON skeleton data to Spine 4.3 JSON', async () => {
  const converter = fakeConverter({ format: 'json', version: '3.5.43' });
  const source = new TextEncoder().encode('{"skeleton":{"spine":"3.5.43"}}');
  const result = await convertLegacySpineAsset(source, 'skeleton', converter);
  assert.equal(result.sourceVersion, '3.5.43');
  assert.equal(result.targetVersion, '4.3');
  assert.deepEqual([...result.buffer], [123, 125]);
  assert.deepEqual(converter.optionsSeen, {
    targetVersion: '4.3',
    targetFormat: 'json',
  });
});

test('converts Spine 3.5 JSON and matching atlas to the Spine 3.7 runtime format', async () => {
  const converter = fakeConverter({ format: 'json', version: '3.5.43' });
  const atlas = new TextEncoder().encode('page.png\\nsize: 512, 512');
  const result = await convertLegacySpineAsset(
    new TextEncoder().encode('{"skeleton":{"spine":"3.5.43"}}'),
    'skeleton',
    converter,
    atlas,
    '3.7',
  );
  assert.equal(result.targetVersion, '3.7');
  assert.equal(converter.optionsSeen.targetVersion, '3.7');
  assert.deepEqual([...converter.optionsSeen.atlas], [...atlas]);
});

test('rejects unsupported legacy JSON and binary skeleton versions', async () => {
  await assert.rejects(
    convertLegacySpineAsset(new Uint8Array([1]), 'skeleton', fakeConverter({ format: 'json', version: '3.6.0' })),
    /Only Spine 3.7 binary or Spine 3.5 JSON/,
  );
  await assert.rejects(
    convertLegacySpineAsset(new Uint8Array([1]), 'skeleton', fakeConverter({ format: 'binary', version: '3.5.43' })),
    /Only Spine 3.7 binary or Spine 3.5 JSON/,
  );
});

test('passes the matching atlas to Spine 3.5 skeleton conversion for mesh UV preservation', async () => {
  const converter = fakeConverter({ format: 'json', version: '3.5.43' });
  const atlas = new TextEncoder().encode('page.png\\nsize: 512, 512\\nregion\\n  xy: 1, 2');
  await convertLegacySpineAsset(
    new TextEncoder().encode('{"skeleton":{"spine":"3.5.43"}}'),
    'skeleton',
    converter,
    atlas,
  );
  assert.deepEqual([...converter.optionsSeen.atlas], [...atlas]);
});

test('rejects any conversion result that reports data loss', async () => {
  const converter = fakeConverter(
    { format: 'binary', version: '3.7.94' },
    { lossCount: 1, maxImpact: 'pose', report: [{ code: 'physics.dropped', path: 'physics.hair', impact: 'pose', remedy: 'none' }] },
  );
  await assert.rejects(
    convertLegacySpineAsset(new Uint8Array([1, 2, 3]), 'skeleton', converter),
    /SPINE_CONVERSION_LOSS_REJECTED: 1 loss events; max impact: pose.*physics\.dropped at physics\.hair/s,
  );
  assert.equal(converter.optionsSeen.failOnLoss, undefined, 'conversion must return the full report before policy rejection');
});

test('converts a legacy atlas to the matching Spine 4.3 atlas format', async () => {
  const converter = fakeConverter({ format: 'atlas', version: '3.7' });
  const result = await convertLegacySpineAsset(new TextEncoder().encode('page.png'), 'atlas', converter);
  assert.equal(result.targetVersion, '4.3');
  assert.equal(converter.optionsSeen.targetFormat, 'atlas');
});

test('does not route JSON or other binary versions through the legacy conversion', async () => {
  await assert.rejects(
    convertLegacySpineAsset(new Uint8Array([1]), 'skeleton', fakeConverter({ format: 'json', version: '3.7.94' })),
    /Only Spine 3.7 binary/,
  );
  await assert.rejects(
    convertLegacySpineAsset(new Uint8Array([1]), 'skeleton', fakeConverter({ format: 'binary', version: '4.0.64' })),
    /Only Spine 3.7 binary/,
  );
});

test('rejects malformed or empty conversion output', async () => {
  await assert.rejects(
    convertLegacySpineAsset(new Uint8Array(0), 'skeleton', fakeConverter({ format: 'binary', version: '3.7.94' })),
    /non-empty/,
  );
  await assert.rejects(
    convertLegacySpineAsset(new Uint8Array([1]), 'skeleton', fakeConverter(
      { format: 'binary', version: '3.7.94' }, { data: new Uint8Array(0) },
    )),
    /empty asset/,
  );
});

test('loads the packaged Spine converter WebAssembly module in Node', async () => {
  const { Converter } = await import('spine-converter');
  const converter = await Converter.load();
  assert.ok(converter.libraryVersion);
  assert.equal(typeof converter.detect, 'function');
  assert.equal(typeof converter.convert, 'function');
});

test('accepts only the documented playback-identical Spine 3.7 skeleton scale approximation and retains its report', async () => {
  const report = [
    { code: 'skeleton.scale.approximated', severity: 'approximated', path: 'bones.root', impact: 'control', remedy: 'none' },
    { code: 'skeleton.scale.approximated', severity: 'approximated', path: 'bones.chain1', impact: 'control', remedy: 'none' },
    { code: 'skeleton.scale.approximated', severity: 'approximated', path: 'bones.bag3_7', impact: 'control', remedy: 'none' },
  ];
  const converter = fakeConverter(
    { format: 'binary', version: '3.7.93' },
    { lossCount: 3, maxImpact: 'control', report },
  );
  const result = await convertLegacySpineAsset(new Uint8Array([1, 2, 3]), 'skeleton', converter);
  assert.equal(result.lossCount, 0, 'identity-scale preview has no effective control losses');
  assert.equal(result.maxImpact, 'none');
  assert.equal(result.reportedLossCount, 3, 'preserve the converter diagnostics without hiding them');
  assert.equal(result.reportedMaxImpact, 'control');
  assert.equal(result.acceptedControlCount, 3);
  assert.deepEqual(result.report, report);

  // The stable code itself defines severity; some converter bindings omit
  // the redundant severity field while preserving code, impact and remedy.
  const compactReport = report.map(({ severity, ...entry }) => entry);
  const compact = fakeConverter(
    { format: 'binary', version: '3.7.93' },
    { lossCount: 3, maxImpact: 'control', report: compactReport },
  );
  const compactResult = await convertLegacySpineAsset(new Uint8Array([1, 2, 3]), 'skeleton', compact);
  assert.equal(compactResult.lossCount, 0);
  assert.equal(compactResult.reportedLossCount, 3);
  assert.equal(compactResult.acceptedControlCount, 3);
  assert.deepEqual(compactResult.report, compactReport);
});

test('does not accept skeleton scale approximations with a different impact or missing report entries', async () => {
  const poseLoss = fakeConverter(
    { format: 'binary', version: '3.7.93' },
    { lossCount: 1, maxImpact: 'pose', report: [
      { code: 'skeleton.scale.approximated', severity: 'approximated', path: 'bones.root', impact: 'pose', remedy: 'none' },
    ] },
  );
  await assert.rejects(
    convertLegacySpineAsset(new Uint8Array([1, 2, 3]), 'skeleton', poseLoss),
    /SPINE_CONVERSION_LOSS_REJECTED/,
  );

  const incompleteReport = fakeConverter(
    { format: 'binary', version: '3.7.93' },
    { lossCount: 1, maxImpact: 'control', report: [] },
  );
  await assert.rejects(
    convertLegacySpineAsset(new Uint8Array([1, 2, 3]), 'skeleton', incompleteReport),
    /SPINE_CONVERSION_LOSS_REJECTED/,
  );
});
