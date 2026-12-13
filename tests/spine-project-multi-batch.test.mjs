import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mergeSpineProjectSelection,
  normalizeProjectPath,
  rememberProjectFilePath,
} from '../src/spine-project-import.js';

const file = (name, path = '') => ({ name, webkitRelativePath: path });

test('stages a .spine source and accepts texture batches without committing early', () => {
  const project = file('hero.spine');
  const first = mergeSpineProjectSelection(null, [], [project]);
  assert.equal(first.projectFile, project);
  assert.deepEqual(first.images, []);
  assert.equal(first.ready, false);

  const batchOne = [
    rememberProjectFilePath(file('body.png'), 'images/body.png'),
    rememberProjectFilePath(file('eyes.png'), 'images/face/eyes.png'),
  ];
  const second = mergeSpineProjectSelection(first.projectFile, first.images, batchOne);
  assert.equal(second.ready, true);
  assert.equal(second.images.length, 2);

  const batchTwo = [
    rememberProjectFilePath(file('fx.png'), 'images/effects/fx.png'),
  ];
  const third = mergeSpineProjectSelection(second.projectFile, second.images, batchTwo);
  assert.equal(third.ready, true);
  assert.deepEqual(third.images.map(item => normalizeProjectPath(item)), [
    'images/body.png', 'images/face/eyes.png', 'images/effects/fx.png',
  ]);
});

test('selecting a different .spine source clears textures staged for the previous project', () => {
  const firstProject = file('first.spine');
  const firstImage = rememberProjectFilePath(file('body.png'), 'images/body.png');
  const first = mergeSpineProjectSelection(null, [], [firstProject, firstImage]);
  const secondProject = file('second.spine');
  const second = mergeSpineProjectSelection(first.projectFile, first.images, [secondProject]);
  assert.equal(second.projectFile, secondProject);
  assert.deepEqual(second.images, []);
  assert.equal(second.ready, false);
});

test('rejects different files targeting the same normalized texture path', () => {
  const project = file('hero.spine');
  const one = rememberProjectFilePath(file('body.png'), 'images/body.png');
  const first = mergeSpineProjectSelection(null, [], [project, one]);
  const duplicate = rememberProjectFilePath(file('body-copy.png'), 'body.png');
  const second = mergeSpineProjectSelection(first.projectFile, first.images, [duplicate]);
  assert.match(second.error, /Duplicate texture path/);
  assert.equal(second.ready, false);
});

test('repeated input and change events for the same texture batch are idempotent', () => {
  const project = file('hero.spine');
  const texture = rememberProjectFilePath(file('body.png'), 'images/body.png');
  const first = mergeSpineProjectSelection(null, [], [project, texture]);
  const repeated = mergeSpineProjectSelection(first.projectFile, first.images, [texture]);
  assert.equal(repeated.ready, true);
  assert.equal(repeated.images.length, 1);
});

test('homepage stages the project until the explicit upload button is pressed', async () => {
  const fs = await import('node:fs/promises');
  const main = await fs.readFile(new URL('../src/main.tsx', import.meta.url), 'utf8');
  const app = await fs.readFile(new URL('../src/SpineApp.tsx', import.meta.url), 'utf8');
  const staging = main.match(/function addProjectSelection\(files: File\[\]\) \{[\s\S]*?\n\}/);
  assert.ok(staging, 'multi-batch staging handler must exist');
  assert.doesNotMatch(staging[0], /startBackgroundUpload\(/,
    'adding the first texture batch must not start an incomplete upload');
  assert.match(main, /window\.__spineLinkCommitProjectSelection = \(\) => \{/,
    'upload must be committed through a separate explicit action');
  assert.match(main, /id="spine-project-upload-button"/,
    'the server-rendered homepage must expose the explicit upload action');
  assert.match(main, /addEventListener\("click",[\s\S]*?__spineLinkCommitProjectSelection/,
    'the static homepage action must invoke the staged upload callback');
  assert.match(main, /window\.setTimeout\(\(\) => \{[\s\S]*?projectSelectionStatus\(/,
    'staged files restored from a static page must stay visible after React mounts');
  assert.match(app, /id="spine-project-upload-button"/,
    'the mounted React app must retain the explicit upload action');
});
