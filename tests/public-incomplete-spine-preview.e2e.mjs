import assert from 'node:assert/strict';

const site = String(process.env.SITE || '').replace(/\/+$/, '');
assert.ok(site.startsWith('https://'), 'SITE must be the public HTTPS production origin');

const id = 'Test_Marchenko-2026-11-15T20-19-59-177Z';
const expectedMessage =
  'The exported atlas is missing 60 referenced texture regions. Re-upload the original .spine project with the complete images/ sequence frames.';
const response = await fetch(site + '/p/' + encodeURIComponent(id), {
  redirect: 'follow',
  signal: AbortSignal.timeout(30000),
});

assert.equal(response.status, 200, 'Permanent Spine project page must remain available');
const html = await response.text();

assert.ok(html.includes(expectedMessage),
  'Public page must explain the 60 missing atlas regions');
assert.match(html, /<meta name="robots" content="noindex,follow">/i,
  'Incomplete runtime export must not be indexed as a playable preview');
assert.match(html, /Download original \.spine/i,
  'The source project download must remain available for repair');
assert.match(html, new RegExp('/assets/library_02/' + id + '/[^"\\s]+\\.spine(?:[?#][^"\\s]*)?(?:["\\s]|$)', 'i'),
  'The download link must target the preserved original .spine file');
assert.doesNotMatch(html, /TURBOSTARS|FX_1|test_TURBOSTARS/i,
  'Internal attachment names and private sequence paths must not leak into public HTML');
assert.doesNotMatch(html, /Automatic Spine Editor export is not configured or failed/i,
  'A missing-atlas failure must not be misreported as a missing Editor license');

console.log('PASS public incomplete Spine project page', JSON.stringify({
  status: response.status,
  missingAtlasRegions: 60,
  sourceProjectDownload: true,
  noindex: true,
  privateAttachmentPathsHidden: true,
}));
