import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../api/github-preview.js', import.meta.url), 'utf8');

test('public Spine player recalculates viewport from the selected animation on initial load', () => {
  const successStart = source.indexOf('success: (loadedPlayer) =>');
  const successEnd = source.indexOf('error: (_player, reason)', successStart);
  assert.notEqual(successStart, -1, 'Spine Player success callback exists');
  const success = source.slice(successStart, successEnd);
  assert.match(success, /refitToContent\(loadedPlayer\)/);
  assert.ok(success.indexOf('refitToContent(loadedPlayer)') < success.indexOf('rememberBaseViewport()'));
});

test('public Spine player recalculates viewport after every animation switch', () => {
  const playStart = source.indexOf('function playAnimationEntry(name)');
  const playEnd = source.indexOf('function playActiveAnimationFromStart()', playStart);
  assert.notEqual(playStart, -1, 'animation playback function exists');
  const play = source.slice(playStart, playEnd);
  assert.match(play, /refitToContent\(targetPlayer\)/);
  assert.ok(play.indexOf('requestAnimationFrame(() => {') < play.indexOf('refitToContent(targetPlayer)'));
});

test('automatic viewport fitting does not override an explicitly locked author layout', () => {
  const fitStart = source.indexOf('function refitToContent(targetPlayer)');
  const fitEnd = source.indexOf('function measuredAnimationBounds', fitStart);
  const fit = source.slice(fitStart, fitEnd);
  assert.match(fit, /activeSet\.value\?\.viewport\?\.__locked/);
});

const app = readFileSync(new URL('../src/SpineApp.tsx', import.meta.url), 'utf8');

test('the main app player re-fits the initial animation before caching its viewport', () => {
  assert.match(app, /refitSpinePlayerToAnimation\(player, playableAnimation\)/);
});

test('the main app player re-fits to the selected clip and preserves zoom after animation selection', () => {
  const selectStart = app.indexOf('const selectAnimation = (animationName: string) => {');
  const selectEnd = app.indexOf('const fitPlayerToAnimation', selectStart);
  assert.notEqual(selectStart, -1, 'main app animation selection handler exists');
  assert.notEqual(selectEnd, -1, 'main app fit action follows the selection handler');
  const select = app.slice(selectStart, selectEnd);
  assert.match(select, /refitSpinePlayerToAnimation\(playerRef\.current, animationName\)/);
  assert.match(select, /rememberCurrentViewport\(\)/);
  assert.match(select, /applyZoomToPlayer\(zoomRef\.current, false\)/);
});

test('the modal Spine player uses the same automatic viewport fitting', () => {
  assert.match(app, /refitSpinePlayerToAnimation\(player, initial\)/);
});
