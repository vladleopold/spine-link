import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const exporter = fs.readFileSync(new URL('../scripts/spine-export-webm.mjs', import.meta.url), 'utf8');
const workflow = fs.readFileSync(new URL('../.github/workflows/spine-export-webm.yml', import.meta.url), 'utf8');
const previewApi = fs.readFileSync(new URL('../api/github-preview.js', import.meta.url), 'utf8');

test('binary skeleton without indexed tracks discovers names using the pinned runtime before selection', () => {
  const warmup = exporter.indexOf('async function warmUpAnimations()');
  const discovery = exporter.indexOf('availableAnimations = await warmUpAnimations()');
  const capture = exporter.indexOf('const captureAnimation = targetAnimation');
  assert.ok(warmup >= 0);
  assert.ok(discovery > warmup && capture > discovery);
  assert.match(exporter, /Discovering binary Spine animation names with the pinned runtime/);
});

test('export metadata records the exact chosen animation and workflow persists it as previewAnimation', () => {
  assert.match(exporter, /const meta = \{[\s\S]*?animation: targetAnimation/);
  assert.match(workflow, /previewAnimation: videoMeta\.animation/);
  assert.match(workflow, /previewStatus: 'ready'/);
});


test('binary preview recovers a visible named skin from the loaded runtime before blocking', () => {
  assert.match(exporter, /window\.__skinNames = function/);
  assert.match(exporter, /window\.__selectSkin = function/);
  assert.match(exporter, /availableSkinNames/);
  assert.match(exporter, /chosenSkin = candidateSkin/);
  assert.doesNotMatch(exporter, /const skinCandidates = \[null\];[\s\S]{0,1200}if \(framePeak < FRAME_PEAK_MIN\)[\s\S]{0,180}break;/);
});


test('published runtime-selected skin is reused by the interactive player', () => {
  assert.match(workflow, /previewSkin: videoMeta\.skin/);
  assert.match(previewApi, /entry\?\.previewSkin/);
  assert.match(previewApi, /skin:.*previewSkin/);
});


test('binary runtime discovery uses the Spine Player 4.3 skeleton.data API', () => {
  assert.match(exporter, /window\\.__warmup\\?\\.skeleton\\?\\.data\\?\\.animations/);
  assert.match(exporter, /player\\.skeleton\\.data\\.skins/);
  assert.match(exporter, /var data = player && player\\.skeleton && player\\.skeleton\\.data/);
  assert.match(exporter, /p\\?\\.skeleton\\?\\.data\\?\\.animations/);
  assert.doesNotMatch(exporter, /(?:player|p|__warmup)\\?*\\.skeletonData/);
});
