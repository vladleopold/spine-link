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


test('converts unweighted Spine 2.1 mesh attachments without changing topology or UVs', () => {
  const source = structuredClone(anniu);
  source.skins.default._0000_anniu1.mesh = {
    type: 'mesh',
    path: 'anniu_mesh',
    uvs: [0, 0, 1, 0, 1, 1, 0, 1],
    triangles: [0, 1, 2, 2, 3, 0],
    vertices: [-10, -10, 10, -10, 10, 10, -10, 10],
    hull: 4,
    edges: [0, 1, 1, 2, 2, 3, 3, 0],
    width: 20,
    height: 20,
  };
  const result = convertSpine21JsonTo38(source);
  assert.equal(result.ok, true, JSON.stringify(result.losses));
  const mesh = result.data.skins[0].attachments._0000_anniu1.mesh;
  assert.equal(mesh.type, 'mesh');
  assert.deepEqual(mesh.uvs, source.skins.default._0000_anniu1.mesh.uvs);
  assert.deepEqual(mesh.triangles, source.skins.default._0000_anniu1.mesh.triangles);
  assert.deepEqual(mesh.vertices, source.skins.default._0000_anniu1.mesh.vertices);
  assert.equal(mesh.hull, 4);
});

test('converts weighted Spine 2.1 mesh vertex encoding and validates bone indices', () => {
  const source = structuredClone(anniu);
  source.skins.default._0000_anniu1.weighted = {
    type: 'mesh',
    uvs: [0, 0, 1, 0, 1, 1],
    triangles: [0, 1, 2],
    vertices: [1, 0, -10, -10, 1, 1, 1, 10, -10, 1, 1, 2, 0, 10, 1],
    hull: 3,
  };
  const result = convertSpine21JsonTo38(source);
  assert.equal(result.ok, true, JSON.stringify(result.losses));
  assert.deepEqual(result.data.skins[0].attachments._0000_anniu1.weighted.vertices, source.skins.default._0000_anniu1.weighted.vertices);

  const invalid = structuredClone(source);
  invalid.skins.default._0000_anniu1.weighted.vertices[1] = 99;
  const rejected = convertSpine21JsonTo38(invalid);
  assert.equal(rejected.ok, false);
  assert.ok(rejected.losses.some((loss) => loss.path.includes('weighted.vertices') && loss.reason === 'invalid-weighted-bone-index'));
});

test('rejects malformed mesh topology and non-finite mesh coordinates', () => {
  const source = structuredClone(anniu);
  source.skins.default._0000_anniu1.mesh = {
    type: 'mesh',
    uvs: [0, 0, 1],
    triangles: [0, 1, 8],
    vertices: [0, 0, 1, 0],
    hull: 99,
  };
  const result = convertSpine21JsonTo38(source);
  assert.equal(result.ok, false);
  assert.ok(result.losses.some((loss) => loss.path.endsWith('.uvs') || loss.path.endsWith('.triangles') || loss.path.endsWith('.hull')));
});


test('converts Spine 2.1 slot color and attachment timelines', () => {
  const source = structuredClone(anniu);
  source.animations.animation.slots = {
    _0000_anniu1: {
      color: [{ time: 0, color: 'ffffffff', curve: 'stepped' }, { time: 0.5, color: 'ff0000ff' }],
      attachment: [{ time: 0, name: '_0000_anniu1' }, { time: 0.5, name: null }],
    },
  };
  const result = convertSpine21JsonTo38(source);
  assert.equal(result.ok, true, JSON.stringify(result.losses));
  assert.deepEqual(result.data.animations.animation.slots._0000_anniu1.color, source.animations.animation.slots._0000_anniu1.color);
  assert.deepEqual(result.data.animations.animation.slots._0000_anniu1.attachment, source.animations.animation.slots._0000_anniu1.attachment);
});

test('converts draw order offsets and event definitions/timelines', () => {
  const source = structuredClone(anniu);
  source.events = { footstep: { int: 2, float: 0.5, string: 'step' } };
  source.animations.animation.draworder = [
    { time: 0, offsets: [{ slot: '_0000_anniu1', offset: -1 }] },
    { time: 0.5, offsets: [] },
  ];
  source.animations.animation.events = [
    { time: 0.25, name: 'footstep', int: 3, float: 1.25, string: 'left' },
  ];
  const result = convertSpine21JsonTo38(source);
  assert.equal(result.ok, true, JSON.stringify(result.losses));
  assert.deepEqual(result.data.events, source.events);
  assert.deepEqual(result.data.animations.animation.drawOrder, source.animations.animation.draworder);
  assert.deepEqual(result.data.animations.animation.events, source.animations.animation.events);
});

test('rejects invalid slot references, event references and draw order offsets', () => {
  const source = structuredClone(anniu);
  source.events = { hit: {} };
  source.animations.animation.slots = { missing: { attachment: [{ time: 0, name: 'x' }] } };
  source.animations.animation.draworder = [{ time: 0, offsets: [{ slot: 'missing', offset: 99 }] }];
  source.animations.animation.events = [{ time: 0, name: 'unknown' }];
  const result = convertSpine21JsonTo38(source);
  assert.equal(result.ok, false);
  assert.ok(result.losses.some((loss) => loss.reason === 'unknown-slot-reference'));
  assert.ok(result.losses.some((loss) => loss.reason === 'unknown-event-reference'));
  assert.ok(result.losses.some((loss) => loss.reason === 'invalid-draw-order-offset'));
});


test('converts Spine 2.1 FFD timelines into Spine 3.8 mesh deform timelines', () => {
  const source = structuredClone(anniu);
  source.skins.default._0000_anniu1.mesh = {
    type: 'mesh', uvs: [0, 0, 1, 0, 1, 1, 0, 1],
    triangles: [0, 1, 2, 2, 3, 0],
    vertices: [-10, -10, 10, -10, 10, 10, -10, 10], hull: 4,
  };
  source.skins.default._0001_anniu2.weighted = {
    type: 'mesh', uvs: [0, 0, 1, 0, 1, 1], triangles: [0, 1, 2],
    vertices: [1, 0, -10, -10, 1, 1, 1, 10, -10, 1, 1, 2, 0, 10, 1], hull: 3,
  };
  source.animations.animation.ffd = {
    default: {
      _0000_anniu1: {
        mesh: [
          { time: 0, vertices: [0, 0, 1, 2, 3, 4, 0, 0] },
          { time: 0.5, offset: 2, vertices: [5, 6] },
        ],
      },
      _0001_anniu2: {
        weighted: [{ time: 0, offset: 2, vertices: [7, 8] }],
      },
    },
  };
  const result = convertSpine21JsonTo38(source);
  assert.equal(result.ok, true, JSON.stringify(result.losses));
  const deform = result.data.animations.animation.deform;
  assert.deepEqual(deform.default._0000_anniu1.mesh, source.animations.animation.ffd.default._0000_anniu1.mesh);
  assert.deepEqual(deform.default._0001_anniu2.weighted, source.animations.animation.ffd.default._0001_anniu2.weighted);
  assert.equal(result.data.animations.animation.ffd, undefined);
});

test('rejects FFD timelines that reference non-mesh attachments or exceed deform vertex bounds', () => {
  const source = structuredClone(anniu);
  source.skins.default._0000_anniu1.mesh = {
    type: 'mesh', uvs: [0, 0, 1, 0], triangles: [0, 1, 1],
    vertices: [0, 0, 1, 0], hull: 2,
  };
  source.animations.animation.ffd = {
    default: {
      _0000_anniu1: {
        mesh: [{ time: 0, offset: 3, vertices: [1, 2] }],
        missing: [{ time: 0, vertices: [1, 2] }],
      },
      _0001_anniu2: {
        region: [{ time: 0, vertices: [1, 2] }],
      },
    },
  };
  const result = convertSpine21JsonTo38(source);
  assert.equal(result.ok, false);
  assert.ok(result.losses.some((loss) => loss.reason === 'unknown-deform-attachment-reference'));
  assert.ok(result.losses.some((loss) => loss.reason === 'invalid-deform-vertex-range'));
  assert.equal(result.data, null);
});
