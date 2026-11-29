import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inspectSpine37RuntimeControlState, isConvertedSpine37BinaryPreview } from '../lib/spine37-runtime-control.js';

const previewSource = readFileSync(new URL('../api/github-preview.js', import.meta.url), 'utf8');
const appSource = readFileSync(new URL('../src/SpineApp.tsx', import.meta.url), 'utf8');
const productionWorkflow = readFileSync(new URL('../.github/workflows/spine37-production-playback-e2e.yml', import.meta.url), 'utf8');

test('accepts only the identity runtime scale used by Spine-Link previews', () => {
  assert.deepEqual(
    inspectSpine37RuntimeControlState({ scaleX: 1, scaleY: 1 }),
    { supported: true, scaleX: 1, scaleY: 1, reason: '' },
  );
});

test('rejects non-unit runtime scale and negative scale that acts as a flip', () => {
  for (const skeleton of [
    { scaleX: 2, scaleY: 1 },
    { scaleX: 1, scaleY: 0.5 },
    { scaleX: -1, scaleY: 1 },
    { scaleX: 1, scaleY: -1 },
  ]) {
    assert.equal(inspectSpine37RuntimeControlState(skeleton).supported, false);
  }
});

test('fails closed when runtime scale state is missing or non-finite', () => {
  for (const skeleton of [null, {}, { scaleX: Number.NaN, scaleY: 1 }, { scaleX: 1, scaleY: Infinity }]) {
    const result = inspectSpine37RuntimeControlState(skeleton);
    assert.equal(result.supported, false);
    assert.notEqual(result.reason, '');
  }
});

test('the production preview enforces identity runtime scale before reporting ready', () => {
  assert.ok(previewSource.includes("import { inspectSpine37RuntimeControlState, isConvertedSpine37BinaryPreview } from '../lib/spine37-runtime-control.js';"));
  assert.ok(previewSource.includes('const isConvertedSpine37BinaryPreview = ${isConvertedSpine37BinaryPreview.toString()};'));
  assert.ok(previewSource.includes('if (isConvertedSpine37BinaryPreview(activeSet.value))'));
  assert.ok(previewSource.includes('const inspectSpine37RuntimeControlState = ${inspectSpine37RuntimeControlState.toString()};'));
  assert.ok(previewSource.includes('if (!runtimeControlState.supported)'));
  assert.ok(previewSource.includes('SPINE37_RUNTIME_CONTROL_STATE_UNSUPPORTED'));

  const guardIndex = previewSource.indexOf('if (!runtimeControlState.supported)');
  const readyIndex = previewSource.indexOf('playerContainer.dataset.previewStatus = "ready"');
  assert.ok(guardIndex >= 0 && readyIndex > guardIndex,
    'the converted 3.7 preview must fail closed before it can become ready');
});

test('Spine-Link player code does not mutate whole-skeleton scale or flip at runtime', () => {
  const runtimeMutation = /(?:\bskeleton\b|\b(?:loadedPlayer|player)\.skeleton)\.(?:scaleX|scaleY|flipX|flipY)\s*=|(?:\bskeleton\b|\b(?:loadedPlayer|player)\.skeleton)\.setScale\s*\(/;
  assert.doesNotMatch(previewSource, runtimeMutation);
  assert.doesNotMatch(appSource, runtimeMutation);
});

test('production playback E2E gates production pushes but also runs on test pull requests', () => {
  assert.match(productionWorkflow, /push:\s*branches:\s*\[main\]/);
  assert.match(productionWorkflow, /pull_request:/);
  assert.match(productionWorkflow, /if:\s*github\.event_name\s*==\s*'push'/);
  assert.ok(productionWorkflow.includes('Wait for this commit\'s Vercel production deployment'));
  assert.ok(productionWorkflow.includes("const contexts = ['Vercel'];"));
  assert.ok(productionWorkflow.includes('node tests/spine37-binary-preview.e2e.mjs'));
});

test('detects converted Spine 3.7 binary from its derived JSON URL without skelUrl', () => {
  const converted = {
    skeletonVersion: '3.7.93',
    runtimeVersionOverride: '4.3',
    jsonUrl: 'https://spine-link.vercel.app/assets/B507201.skel.json?v=spine37-binary-convert-v2&spineRuntime=4.3',
  };
  assert.equal(isConvertedSpine37BinaryPreview(converted), true);
  assert.equal(isConvertedSpine37BinaryPreview({
    skeletonVersion: '3.7.93',
    jsonUrl: 'https://spine-link.vercel.app/assets/native.json',
  }), false, 'native 3.7 JSON must not use the binary conversion guard');
  assert.equal(isConvertedSpine37BinaryPreview({
    skeletonVersion: '4.3.0',
    runtimeVersionOverride: '4.3',
    jsonUrl: converted.jsonUrl,
  }), false, 'unrelated Spine versions must not use the binary conversion guard');
});
