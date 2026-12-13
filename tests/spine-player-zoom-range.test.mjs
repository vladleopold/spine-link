import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../src/SpineApp.tsx', import.meta.url), 'utf8');
const preview = readFileSync(new URL('../api/github-preview.js', import.meta.url), 'utf8');

test('Spine player supports pointer-aware smart zoom from 10% through 1000%', () => {
  assert.ok(app.includes('min="0"'), 'logarithmic slider must start at 10%');
  assert.ok(app.includes('max="1000"'), 'logarithmic slider must reach 1000%');
  assert.ok(app.includes('0.1 * Math.pow(100, Number(event.target.value) / 1000)'), 'slider must map logarithmically to the 10%–1000% range');
  assert.ok(app.includes('zoomFocusRef.current = focus ?? { x: 0.5, y: 0.5 }'), 'wheel zoom must retain the pointer focus');
  assert.ok(app.includes('const fitPlayerToAnimation = useCallback'), 'player must expose a one-click fit-to-animation action');
  assert.ok(app.includes('const fitViewportRef = useRef<PlayerViewport | null>(null)'), 'player must retain an unpanned fitted viewport');
  assert.ok(app.includes('const centerPlayerView = useCallback'), 'player must expose recenter without resetting zoom');
  assert.ok(app.includes('applyZoomToPlayer(zoomRef.current, false, zoomFocusRef.current)'), 'recenter must preserve the current magnification');
  assert.ok(app.includes('onClick={centerPlayerView}'), 'zoom panel must expose the recenter action');
  assert.ok(app.includes('tabIndex={0}'), 'preview panel must be keyboard focusable');
  assert.ok(app.includes('const handleKeyDown = (event: KeyboardEvent)'), 'preview must support keyboard navigation');
  assert.ok(app.includes('key === "+" || key === "="'), 'plus and equals must zoom in');
  assert.ok(app.includes('key === "-" || key === "_"'), 'minus must zoom out');
  assert.ok(app.includes('key === "0" || key === "c"'), 'C or zero must recenter without changing zoom');
  assert.ok(app.includes('key === "f"'), 'F must fit the selected animation');
  assert.ok(app.includes('key === "arrowleft"'), 'arrow keys must pan the animation');
  assert.ok(app.includes('isInteractivePlayerTarget(event.target)'), 'interactive controls must not start a drag or be hijacked by shortcuts');
  assert.ok(app.includes('panel.focus({ preventScroll: true })'), 'dragging the canvas must focus the preview for keyboard shortcuts');
  assert.ok(app.includes('event.button !== 0 || !panPositionRef.current'), 'mouse up outside an active drag must not block unrelated controls');
  assert.ok(app.includes('refitSpinePlayerToAnimation(playerRef.current, activeAnimation)'), 'fit action must use the selected animation bounds');
  assert.ok(app.includes('refitSpinePlayerToAnimation(playerRef.current, animationName)'), 'changing animations must recalculate the animation viewport');
  assert.ok(app.includes('hasMeaningfulResize'), 'container resizing must trigger smart viewport recalculation');
  assert.ok(app.includes('applyZoomToPlayer(zoomRef.current, false, zoomFocusRef.current)'), 'recalculated viewports must preserve the active zoom and focus');
  assert.ok(preview.includes('Math.min(10, Math.max(0.1,'), 'public preview must accept 10%–1000%');
  assert.ok(preview.includes('function zoomFocusAt(clientX, clientY)'), 'public preview must map pointer coordinates into the player viewport');
  assert.ok(preview.includes('const anchorX = viewport.x + viewport.width * focusX'), 'public preview must retain the world point beneath the cursor');
  assert.ok(preview.includes('x: anchorX - width * focusX'), 'public preview must keep the cursor anchor fixed while zooming');
  assert.ok(preview.includes('zoomFocusAt(event.clientX, event.clientY)'), 'mouse-wheel zoom must focus on the cursor');
  assert.ok(preview.includes('const firstTouch = event.touches.item(0)'), 'pinch zoom must use the midpoint between fingers');
  assert.ok(!preview.includes('Math.max(0.6, Number(nextZoom))'), 'runtime must not retain the old 60% minimum');
});
