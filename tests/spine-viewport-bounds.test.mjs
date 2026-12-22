import assert from 'node:assert/strict';
import { detectSpineBoundsOutliers } from '../lib/spine-viewport-bounds.js';

const normal = Array.from({ length: 12 }, (_, index) => ({
  index,
  slot: 'normal-' + index,
  x: -1200 + index * 180,
  y: -600 + (index % 4) * 200,
  width: 600,
  height: 600,
}));
const targetRows = [
  ...normal,
  { index: 20, slot: 'ID2_BG1', x: -1819.2, y: -1909.6, width: 3634.4, height: 3636 },
  { index: 21, slot: 'ID2_BG_front', x: -33424.8, y: -55436.1, width: 31734.4, height: 110505.1 },
  { index: 22, slot: 'ID2_BG_front2', x: 1661.6, y: -55436.1, width: 31734.4, height: 110505.1 },
  { index: 23, slot: 'ID2_BG_front3', x: -5666.7, y: -33522.8, width: 12909.5, height: 31734.4 },
  { index: 24, slot: 'ID2_BG_front4', x: -6151.5, y: 1589.2, width: 12909.5, height: 31734.4 },
  { index: 25, slot: 'candle_fire5', x: 1203.4, y: 939.2, width: 41.5, height: 78.2 },
  { index: 26, slot: 'ID2_shadow_leg', x: 184.1, y: -679.6, width: 585, height: 1081 },
];

const result = detectSpineBoundsOutliers(targetRows);
assert.deepEqual(result.excludedSlots.sort(), [
  'ID2_BG_front', 'ID2_BG_front2', 'ID2_BG_front3', 'ID2_BG_front4',
].sort());
assert.ok(!result.excludedSlots.includes('ID2_BG1'), 'normal background should remain in the fit');
assert.ok(result.stats.areaLimit >= 100_000_000);
assert.ok(result.stats.distanceLimit >= 4_800);

const centeredLargeBackground = detectSpineBoundsOutliers([
  ...normal,
  { index: 30, slot: 'centered-background', x: -5000, y: -5000, width: 10000, height: 10000 },
]);
assert.deepEqual(centeredLargeBackground.excludedSlots, [],
  'a large attachment centered on the scene must not be excluded');

const empty = detectSpineBoundsOutliers([]);
assert.deepEqual(empty.excludedIndices, []);
console.log('PASS Spine viewport fitting excludes only oversized, spatially detached attachments');
