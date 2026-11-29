import test from 'node:test';
import assert from 'node:assert/strict';
import { convertSpine21JsonTo38 } from '../lib/spine-21-json-converter.js';

const anniu = {
  skeleton: { hash: 'Tt/8Us1ATlnHxMnq0MXX0nVS//0', spine: '2.1.27', width: 213.92, height: 69.58, images: '' },
  bones: [
    { name: 'root' },
    { name: 'bone2', parent: 'root', length: 80.6, rotation: 180 },
    { name: 'bone', parent: 'bone2', length: 62.08, rotation: -90 },
  ],
  slots: [
    { name: '_0002_anniu3', bone: 'bone2', attachment: '_0002_anniu3' },
    { name: '_0001_anniu2', bone: 'bone', attachment: '_0001_anniu2' },
    { name: '_0000_anniu1', bone: 'bone2', attachment: '_0000_anniu1' },
  ],
  skins: {
    default: {
      _0000_anniu1: { _0000_anniu1: { x: -3.71, y: 1.69, rotation: -180, width: 206, height: 48 } },
      _0001_anniu2: { _0001_anniu2: { x: 18.38, y: -3.99, rotation: -90, width: 165, height: 51 } },
      _0002_anniu3: { _0002_anniu3: { x: 1.2, y: -1.95, rotation: -180, width: 212, height: 54 } },
    },
  },
  animations: {
    animation: { bones: { bone2: { rotate: [{ time: 0, angle: 0, curve: 'stepped' }, { time: 0.6666, angle: 0 }], translate: [{ time: 0, x: 0, y: 0, curve: 'stepped' }, { time: 0.6666, x: 0, y: 0 }], scale: [{ time: 0, x: 1, y: 1 }, { time: 0.1666, x: 1.046, y: 1.046 }, { time: 0.5, x: 0.953, y: 0.953 }, { time: 0.6666, x: 1, y: 1 }] }, bone: { rotate: [{ time: 0, angle: 0, curve: 'stepped' }, { time: 0.6666, angle: 0 }], translate: [{ time: 0, x: 0, y: 0, curve: 'stepped' }, { time: 0.6666, x: 0, y: 0 }], scale: [{ time: 0, x: 1, y: 1, curve: 'stepped' }, { time: 0.6666, x: 1, y: 1 }] } } },
    animation2: { bones: { bone2: { rotate: [{ time: 0, angle: 0, curve: 'stepped' }, { time: 0.6666, angle: 0 }], translate: [{ time: 0, x: 0, y: 0, curve: 'stepped' }, { time: 0.6666, x: 0, y: 0 }], scale: [{ time: 0, x: 1, y: 1, curve: 'stepped' }, { time: 0.6666, x: 1, y: 1 }] }, bone: { rotate: [{ time: 0, angle: 0, curve: 'stepped' }, { time: 0.6666, angle: 0 }], translate: [{ time: 0, x: 0, y: 0 }, { time: 0.1666, x: 0, y: 4.59 }, { time: 0.5, x: 0, y: 1.05 }, { time: 0.6666, x: 0, y: 0 }], scale: [{ time: 0, x: 1, y: 1, curve: 'stepped' }, { time: 0.6666, x: 1, y: 1 }] } } },
    animation3: { bones: { bone2: { rotate: [{ time: 0, angle: 0, curve: 'stepped' }, { time: 0.6666, angle: 0, curve: 'stepped' }, { time: 0.8333, angle: 0 }], translate: [{ time: 0, x: 0, y: 0, curve: 'stepped' }, { time: 0.6666, x: 0, y: 0, curve: 'stepped' }, { time: 0.8333, x: 0, y: 0 }], scale: [{ time: 0, x: 1, y: 1 }, { time: 0.1666, x: 1.066, y: 1.066, curve: 'stepped' }, { time: 0.6666, x: 1.066, y: 1.066 }, { time: 0.8333, x: 1, y: 1 }] }, bone: { rotate: [{ time: 0, angle: 0, curve: 'stepped' }, { time: 0.6666, angle: 0, curve: 'stepped' }, { time: 0.8333, angle: 0 }], translate: [{ time: 0, x: 0, y: 0 }, { time: 0.1666, x: 0, y: 12.63, curve: 'stepped' }, { time: 0.6666, x: 0, y: 12.63 }, { time: 0.8333, x: 0, y: 0 }], scale: [{ time: 0, x: 1, y: 1, curve: 'stepped' }, { time: 0.6666, x: 1, y: 1, curve: 'stepped' }, { time: 0.8333, x: 1, y: 1 }] } } },
  },
};

test('converts the real Spine 2.1.27 anniu JSON without dropping animation keys', () => {
  const result = convertSpine21JsonTo38(anniu);
  assert.equal(result.ok, true, JSON.stringify(result.losses));
  assert.equal(result.data.skeleton.spine, '3.8.99');
  assert.deepEqual(result.animations, ['animation', 'animation2', 'animation3']);
  assert.equal(result.data.skins[0].name, 'default');
  assert.equal(result.data.skins[0].attachments._0001_anniu2._0001_anniu2.width, 165);
  assert.deepEqual(
    result.data.animations.animation.bones.bone2.scale.map((key) => [key.time, key.x, key.y]),
    [[0, 1, 1], [0.1666, 1.046, 1.046], [0.5, 0.953, 0.953], [0.6666, 1, 1]],
  );
  assert.equal(result.data.animations.animation.bones.bone2.rotate[0].curve, 'stepped');
  assert.deepEqual(result.losses, []);
});

test('fails closed when a Spine 2.1.27 feature has no proven 3.8 mapping', () => {
  const source = structuredClone(anniu);
  source.bones[1].inheritRotation = false;
  const result = convertSpine21JsonTo38(source);
  assert.equal(result.ok, false);
  assert.ok(result.losses.some((loss) => loss.path === 'bones[1].inheritRotation'));
  assert.equal(result.data, null);
});

test('fails closed on flip timelines instead of silently dropping them', () => {
  const source = structuredClone(anniu);
  source.animations.animation.bones.bone2.flipX = [{ time: 0, x: true }];
  const result = convertSpine21JsonTo38(source);
  assert.equal(result.ok, false);
  assert.ok(result.losses.some((loss) => loss.path.includes('.flipX')));
});

test('rejects non-2.1 source versions and malformed structures', () => {
  const newer = convertSpine21JsonTo38({ ...anniu, skeleton: { ...anniu.skeleton, spine: '3.8.99' } });
  assert.equal(newer.ok, false);
  const malformed = convertSpine21JsonTo38({ skeleton: { spine: '2.1.27' }, bones: [], slots: [], skins: {}, animations: {} });
  assert.equal(malformed.ok, false);
});
