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

import { convertLegacySpineAsset } from '../lib/spine-binary-conversion.js';

test('preserves per-bone local scale through the actual Spine 3.7 binary to 4.3 conversion path', async () => {
  const converter = await Converter.load();
  const source = {
    skeleton: { hash: 'local-scale-binary-fixture', spine: '3.7.94' },
    bones: [
      { name: 'root', scaleX: 1.125, scaleY: 0.875 },
      { name: 'chain1', parent: 'root', scaleX: 1.25, scaleY: 0.75 },
      { name: 'bag3_7', parent: 'chain1', scaleX: -1.5, scaleY: 2.25 },
    ],
  };

  const sourceBinary = converter.convert(new TextEncoder().encode(JSON.stringify(source)), {
    targetVersion: '3.7',
    targetFormat: 'binary',
  });
  assert.equal(converter.detect(sourceBinary.data).format, 'binary');
  assert.match(converter.detect(sourceBinary.data).version, /^3\.7(?:\.|$)/);

  const convertedResult = await convertLegacySpineAsset(sourceBinary.data, 'skeleton', converter);
  const converted = JSON.parse(convertedResult.buffer.toString('utf8'));
  const scalesByBone = new Map(converted.bones.map((bone) => [
    bone.name,
    { scaleX: bone.scaleX ?? 1, scaleY: bone.scaleY ?? 1 },
  ]));

  assert.deepEqual(scalesByBone.get('root'), { scaleX: 1.125, scaleY: 0.875 });
  assert.deepEqual(scalesByBone.get('chain1'), { scaleX: 1.25, scaleY: 0.75 });
  assert.deepEqual(scalesByBone.get('bag3_7'), { scaleX: -1.5, scaleY: 2.25 });
});

test('preserves independent per-bone setup scales and scale timelines through Spine 3.7 binary conversion', async () => {
  const converter = await Converter.load();
  const source = {
    skeleton: { hash: 'local-scale-timeline-binary-fixture', spine: '3.7.94' },
    bones: [
      { name: 'root' },
      { name: 'chain1', parent: 'root', scaleX: 1.25, scaleY: 0.75 },
      { name: 'bag3_7', parent: 'chain1', scaleX: -1.5, scaleY: 2.25 },
    ],
    animations: {
      independentBoneScale: {
        bones: {
          chain1: { scale: [
            { time: 0, x: 0.8, y: 1.2 },
            { time: 1, x: 1.4, y: 0.6 },
          ] },
          bag3_7: { scale: [
            { time: 0, x: 1.1, y: 0.9 },
            { time: 1, x: -0.7, y: 1.8 },
          ] },
        },
      },
    },
  };
  const sourceBinary = converter.convert(new TextEncoder().encode(JSON.stringify(source)), {
    targetVersion: '3.7',
    targetFormat: 'binary',
  });
  assert.equal(converter.detect(sourceBinary.data).format, 'binary');
  const convertedResult = await convertLegacySpineAsset(sourceBinary.data, 'skeleton', converter);
  const converted = JSON.parse(convertedResult.buffer.toString('utf8'));
  const setupScales = new Map(converted.bones.map(bone => [
    bone.name,
    { scaleX: bone.scaleX ?? 1, scaleY: bone.scaleY ?? 1 },
  ]));
  assert.deepEqual(setupScales.get('chain1'), { scaleX: 1.25, scaleY: 0.75 });
  assert.deepEqual(setupScales.get('bag3_7'), { scaleX: -1.5, scaleY: 2.25 });

  const timelines = converted.animations.independentBoneScale.bones;
  assert.deepEqual(
    timelines.chain1.scale.map(({ time, x, y }) => ({ time, x, y })),
    [{ time: 0, x: 0.8, y: 1.2 }, { time: 1, x: 1.4, y: 0.6 }],
  );
  assert.deepEqual(
    timelines.bag3_7.scale.map(({ time, x, y }) => ({ time, x, y })),
    [{ time: 0, x: 1.1, y: 0.9 }, { time: 1, x: -0.7, y: 1.8 }],
  );
});
