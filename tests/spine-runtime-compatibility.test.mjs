import test from 'node:test';
import assert from 'node:assert/strict';
import { runtimeVersionOverrideForSpineSkeleton, isSupportedSpinePlayerSource } from '../lib/spine-runtime-file-selection.js';
import { sanitizeSkeletonJson, sanitizeSkeletonJsonText } from '../lib/spine-json-sanitize.js';

test('routes Spine 2.1 JSON skeletons through the strict 3.8 conversion runtime', () => {
  assert.equal(runtimeVersionOverrideForSpineSkeleton('2.1.27', false), '3.8');
  assert.equal(runtimeVersionOverrideForSpineSkeleton('2.1.27', true), '');
});

test('accepts Spine 2.1 only when the source is a converted 3.8 JSON asset', () => {
  assert.equal(isSupportedSpinePlayerSource(
    '2.1.27', false, '3.8',
    '/assets/anniu.json.spine38?v=fixture&spineRuntime=2.1-to-3.8',
  ), true);
  assert.equal(isSupportedSpinePlayerSource(
    '2.1.27', false, '3.8', '/assets/anniu.json?v=fixture',
  ), false, 'raw 2.1 JSON must not be passed to the 3.8 player');
  assert.equal(isSupportedSpinePlayerSource(
    '2.1.27', true, '3.8', '/assets/anniu.skel',
  ), false, 'binary 2.1 must remain unsupported');
  assert.equal(isSupportedSpinePlayerSource(
    '2.1.27', false, '4.3', '/assets/anniu.json.spine38?v=fixture',
  ), false, 'the conversion route must match its 3.8 runtime');
  assert.equal(isSupportedSpinePlayerSource(
    '2.2.0', false, '3.8', '/assets/anniu.json.spine38?v=fixture',
  ), false, 'other 2.x versions must remain blocked');
  assert.equal(isSupportedSpinePlayerSource('3.8', false, '', '/assets/legacy.json'), true,
    'supported major.minor 3.8 exports remain accepted');
  assert.equal(isSupportedSpinePlayerSource('4.3', false, '', '/assets/current.json'), true,
    'supported major.minor 4.3 exports remain accepted');
  assert.equal(isSupportedSpinePlayerSource('4.1-from-4.2.43', false, '', '/assets/legacy-provenance.json'), true,
    'known imported 4.1 provenance marker remains accepted');
  assert.equal(isSupportedSpinePlayerSource('4.1-custom-suffix', false, '', '/assets/unknown-provenance.json'), false,
    'unknown version suffixes remain rejected');
});

test('routes Spine 3.7 binary skeletons through the 4.3 conversion runtime', () => {
  assert.equal(runtimeVersionOverrideForSpineSkeleton('3.7.94', true), '4.3');
});

test('keeps Spine 3.7 JSON skeletons on their native 3.7 player', () => {
  assert.equal(runtimeVersionOverrideForSpineSkeleton('3.7.94', false), '');
});

test('does not override native Spine 3.8 binary runtime selection', () => {
  assert.equal(runtimeVersionOverrideForSpineSkeleton('3.8.99', true), '');
});

test('does not override Spine 4.x runtime selection', () => {
  assert.equal(runtimeVersionOverrideForSpineSkeleton('4.2.120', true), '');
});

test('normalizes legacy object-keyed Spine 3.8 skins into the runtime array format', () => {
  const source = {
    skeleton: {spine:'3.8.97'},
    skins: {default: {body: {mesh: {type:'mesh'}}}},
  };
  const result = sanitizeSkeletonJson(source);
  assert.ok(Array.isArray(result.skins));
  assert.equal(result.skins[0].name, 'default');
  assert.equal(result.skins[0].attachments.body.mesh.type, 'mesh');
  assert.deepEqual(result.skins[0].attachments.body.mesh.uvs, []);
  assert.deepEqual(result.skins[0].attachments.body.mesh.vertices, []);
  assert.deepEqual(result.skins[0].attachments.body.mesh.triangles, []);
});

test('keeps Spine 3.7 object-keyed skins in their native format', () => {
  const source = {skeleton:{spine:'3.7.94'},skins:{default:{body:{image:{type:'region'}}}}};
  const result = sanitizeSkeletonJson(source);
  assert.equal(Array.isArray(result.skins), false);
  assert.ok(result.skins.default.body.image);
});

test('continues to sanitize Spine 4.x array-based skin records', () => {
  const source = {
    skeleton: {spine:'4.2.120'},
    skins: [{name:'default', attachments:{body:{mesh:{type:'mesh'}}}}],
  };
  const result = sanitizeSkeletonJson(source);
  assert.equal(result.skins[0].name, 'default');
  assert.deepEqual(result.skins[0].attachments.body.mesh.uvs, []);
});
test('continues to sanitize Spine 4.x array-based skin records', () => {
  const source = {
    skeleton: {spine:'4.2.120'},
    skins: [{name:'default', attachments:{body:{mesh:{type:'mesh'}}}}],
  };
  const result = sanitizeSkeletonJson(source);
  assert.equal(result.skeleton.spine, '4.2.120');
  assert.deepEqual(result.skins[0].attachments.body.mesh.uvs, []);
});

test('normalizes the actual Spine 3.8 JSON asset response before serving it to the player', () => {
  const source = JSON.stringify({
    skeleton:{spine:'3.8.97'},
    skins:{default:{body:{mesh:{type:'mesh'}}}},
  });
  const normalized = JSON.parse(sanitizeSkeletonJsonText(source));
  assert.ok(Array.isArray(normalized.skins));
  assert.equal(normalized.skins[0].name, 'default');
  assert.ok(normalized.skins[0].attachments.body.mesh);
});

test('leaves unrelated JSON assets untouched by the Spine sanitizer', () => {
  const source = '{"name":"not-a-skeleton","items":[1,2,3]}';
  assert.equal(sanitizeSkeletonJsonText(source), source);
});
