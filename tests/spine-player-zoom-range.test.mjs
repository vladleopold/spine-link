import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { clampSpineZoom, zoomFromSlider, sliderFromZoom } from '../lib/spine-zoom.mjs';

const app = readFileSync(new URL('../src/SpineApp.tsx', import.meta.url), 'utf8');
const preview = readFileSync(new URL('../api/github-preview.js', import.meta.url), 'utf8');

test('zoom is clamped to the full 25%–1000% range', () => {
  assert.equal(clampSpineZoom(0.1), 0.25);
  assert.equal(clampSpineZoom(1), 1);
  assert.equal(clampSpineZoom(10), 10);
  assert.equal(clampSpineZoom(12), 10);
});

test('zoom slider uses logarithmic mapping for precise control across the range', () => {
  assert.equal(zoomFromSlider(0), 0.25);
  assert.equal(zoomFromSlider(100), 10);
  assert.equal(zoomFromSlider(sliderFromZoom(0.25)), 0.25);
  assert.ok(Math.abs(zoomFromSlider(sliderFromZoom(1)) - 1) < 1e-10);
  assert.equal(zoomFromSlider(sliderFromZoom(10)), 10);
  assert.ok(zoomFromSlider(50) > 1 && zoomFromSlider(50) < 2);
});

test('editor exposes 25%–1000% zoom with logarithmic slider mapping', () => {
  assert.ok(app.includes('max="100"'), 'slider uses normalized logarithmic range');
  assert.ok(app.includes('sliderFromZoom(zoom)'), 'slider maps zoom to its logarithmic position');
  assert.ok(app.includes('zoomFromSlider(Number(event.target.value))'), 'slider maps its position back to zoom');
  assert.ok(app.includes('clampSpineZoom(nextZoom)'), 'editor clamps to 25%–1000%');
});

test('public Spine runtime accepts 25%–1000% zoom', () => {
  assert.ok(preview.includes('Math.min(10, Math.max(0.25, Number(nextZoom) || 1))'), 'runtime clamps to 25%–1000%');
  assert.ok(!preview.includes('Math.min(4, Math.max(0.25, Number(nextZoom)))'), 'runtime does not retain the 400% cap');
});

test('zoom safely falls back to 100% for non-finite values', () => {
  assert.equal(clampSpineZoom(Number.NaN), 1);
  assert.equal(clampSpineZoom(Number.POSITIVE_INFINITY), 1);
  assert.equal(clampSpineZoom(Number.NEGATIVE_INFINITY), 1);
});

test('slider input remains bounded when values are outside its range', () => {
  assert.equal(zoomFromSlider(-10), 0.25);
  assert.equal(zoomFromSlider(110), 10);
  assert.equal(zoomFromSlider(Number.NaN), 0.25);
});
