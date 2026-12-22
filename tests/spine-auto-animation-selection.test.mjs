import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../api/github-preview.js', import.meta.url), 'utf8');

test('public preview embeds the tested automatic animation resolver and sentinel normalizer', () => {
  assert.match(source, /import \{ choosePreviewAnimation, isAutomaticAnimationRequest \} from '\.\.\/scripts\/preview-animation-choice\.mjs';/);
  assert.match(source, /const choosePreviewAnimation = \$\{choosePreviewAnimation\.toString\(\)\};/);
  assert.match(source, /const isAutomaticAnimationRequest = \$\{isAutomaticAnimationRequest\.toString\(\)\};/);
});

test('SPINE_AUTO aliases are normalized before the URL value reaches Spine Player', () => {
  assert.match(source, /if \(isAutomaticAnimationRequest\(queryAnimation\)\)\s*\{/);
  assert.match(source, /if \(!activeAnimation\.name && isAutomaticAnimationRequest\(queryValue\("animation"\)\)\)/);
  assert.match(source, /const requestedAnimation = activeAnimation\.name;/);
  assert.match(source, /const selectedAnimation = activeAnimation\.name \|\| requestedAnimation/);
});

test('binary .skel runtime uses its recorded previewAnimation when defaultAnimation is an automatic sentinel', () => {
  assert.match(source, /const previewAnimation = typeof entry\?\.previewAnimation === 'string' \? entry\.previewAnimation\.trim\(\) : '';/);
  assert.match(source, /const automaticDefaultAnimation = isAutomaticAnimationRequest\(defaultAnimation\)/);
  assert.match(source, /animation: automaticDefaultAnimation/);
  assert.match(source, /activeSet\.value\?\.animation \|\| ""/);
});
