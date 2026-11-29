import test from 'node:test';
import assert from 'node:assert/strict';
import { Converter } from 'spine-converter';

test('preserves each Spine 3.7 bone local scale component in Spine 4.3 JSON', async () => {
  const source = {
    skeleton: { hash: 'h', spine: '3.7.94' },
    bones: [
      { name: 'root', scaleX: 1.125, scaleY: 0.875 },
      { name: 'chain1', parent: 'root', scaleX: 1.25, scaleY: 0.75 },
      { name: 'bag3_7', parent: 'chain1', scaleX: -1.5, scaleY: 2.25 },
    ],
  };
  const converter = await Converter.load();
  const result = converter.convert(new TextEncoder().encode(JSON.stringify(source)), {
    targetVersion: '4.3',
    targetFormat: 'json',
  });

  const converted = JSON.parse(new TextDecoder().decode(result.data));
  const scalesByBone = new Map(converted.bones.map((bone) => [
    bone.name,
    { scaleX: bone.scaleX ?? 1, scaleY: bone.scaleY ?? 1 },
  ]));

  assert.deepEqual(scalesByBone.get('root'), { scaleX: 1.125, scaleY: 0.875 });
  assert.deepEqual(scalesByBone.get('chain1'), { scaleX: 1.25, scaleY: 0.75 });
  assert.deepEqual(scalesByBone.get('bag3_7'), { scaleX: -1.5, scaleY: 2.25 });
});

test('preserves independent scale timelines on individual Spine 3.7 bones', async () => {
  const source = {
    skeleton: { hash: 'timeline-scale', spine: '3.7.94' },
    bones: [
      { name: 'root' },
      { name: 'chain1', parent: 'root', scaleX: 1.25, scaleY: 0.75 },
      { name: 'bag3_7', parent: 'chain1', scaleX: -1.5, scaleY: 2.25 },
    ],
    animations: {
      independentBoneScale: {
        bones: {
          chain1: {
            scale: [
              { time: 0, x: 0.8, y: 1.2 },
              { time: 1, x: 1.4, y: 0.6 },
            ],
          },
          bag3_7: {
            scale: [
              { time: 0, x: 1.1, y: 0.9 },
              { time: 1, x: -0.7, y: 1.8 },
            ],
          },
        },
      },
    },
  };
  const converter = await Converter.load();
  const result = converter.convert(new TextEncoder().encode(JSON.stringify(source)), {
    targetVersion: '4.3',
    targetFormat: 'json',
  });
  const converted = JSON.parse(new TextDecoder().decode(result.data));
  const timelines = converted.animations.independentBoneScale.bones;
  const setupScales = new Map(converted.bones.map(bone => [
    bone.name,
    { scaleX: bone.scaleX ?? 1, scaleY: bone.scaleY ?? 1 },
  ]));
  assert.deepEqual(setupScales.get('chain1'), { scaleX: 1.25, scaleY: 0.75 });
  assert.deepEqual(setupScales.get('bag3_7'), { scaleX: -1.5, scaleY: 2.25 });

  assert.deepEqual(
    timelines.chain1.scale.map(({ time, x, y }) => ({ time, x, y })),
    [{ time: 0, x: 0.8, y: 1.2 }, { time: 1, x: 1.4, y: 0.6 }],
  );
  assert.deepEqual(
    timelines.bag3_7.scale.map(({ time, x, y }) => ({ time, x, y })),
    [{ time: 0, x: 1.1, y: 0.9 }, { time: 1, x: -0.7, y: 1.8 }],
  );
});
