import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectSpineRuntimeBundle, mergeSpineUploadFiles, expandSpineZipFiles } from '../lib/spine-runtime-bundle.js';
import { validateProjectSelection, projectFilePath } from '../src/spine-project-import.js';

const file = (name, text='') => new File([text], name);
const atlas = 'page.png\nsize: 256,256\nformat: RGBA8888\nfilter: Linear,Linear\nrepeat: none\n\nregion\n  rotate: false\n  xy: 0,0\n  size: 32,32\n  orig: 32,32\n  offset: 0,0\n  index: -1\n';

test('waits for a complete JSON + atlas + atlas-declared texture bundle', async () => {
  const json=file('hero.json','{"skeleton":{"spine":"4.3.26"},"bones":[{"name":"root"}]}');
  const a=file('hero.atlas',atlas);
  const png=file('page.png','fake-png');
  assert.equal((await inspectSpineRuntimeBundle([json,a])).status,'waiting');
  assert.deepEqual((await inspectSpineRuntimeBundle([json,a,png])).missing,[]);
  assert.equal((await inspectSpineRuntimeBundle([json,a,png])).status,'ready');
});

test('requires every atlas page and rejects unrelated extra textures', async () => {
  const multi=atlas.replace('page.png','page-a.png')+'\npage-b.png\nsize: 128,128\nformat: RGBA8888\nfilter: Linear,Linear\nrepeat: none\n';
  const json=file('hero.json','{"skeleton":{"spine":"4.3.26"},"bones":[{"name":"root"}]}');
  const a=file('hero.atlas',multi);
  assert.deepEqual((await inspectSpineRuntimeBundle([json,a,file('page-a.png')])).missing,['page-b.png']);
  const result=await inspectSpineRuntimeBundle([json,a,file('page-a.png'),file('page-b.png'),file('unused.png')]);
  assert.equal(result.status,'invalid');
  assert.deepEqual(result.unexpected,['unused.png']);
});

test('merges Android one-file selections without losing prior files or duplicating them', () => {
  const first=file('hero.json'), second=file('hero.atlas');
  const merged=mergeSpineUploadFiles([first],[second,first]);
  assert.deepEqual(merged.map(x=>x.name),['hero.json','hero.atlas']);
});

test('does not mistake a region filename ending in PNG for an atlas page', async () => {
  const withPngRegion = atlas.replace('region\\n', 'region.png\\n').replace('  size: 32,32', '  size: 32,32');
  const json=file('hero.json','{"skeleton":{"spine":"4.3.26"},"bones":[{"name":"root"}]}');
  const result=await inspectSpineRuntimeBundle([json,file('hero.atlas',withPngRegion),file('page.png')]);
  assert.equal(result.status,'ready');
  assert.deepEqual(result.required,['page.png']);
});

test("expands a ZIP archive into the same validated runtime bundle while retaining paths", async () => {
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  zip.file("export/hero.json", '{"skeleton":{"spine":"4.3.26"},"bones":[{"name":"root"}]}');
  zip.file("export/hero.atlas", atlas);
  zip.file("export/page.png", "fake-png");
  const bytes = await zip.generateAsync({ type: "uint8array" });
  const archive = new File([bytes], "hero-export.zip");
  const expanded = await expandSpineZipFiles([archive]);
  assert.deepEqual(expanded.map(file => file.name).sort(), ["hero.atlas","hero.json","page.png"]);
  assert.equal(expanded.find(file => file.name === "page.png").webkitRelativePath, "export/page.png");
  assert.equal((await inspectSpineRuntimeBundle(expanded)).status, "ready");
});

test('accepts a selected project folder and preserves nested images paths', () => {
  const project = file('hero.spine');
  Object.defineProperty(project, 'webkitRelativePath', { value: 'HeroProject/hero.spine' });
  const texture = file('page.png');
  Object.defineProperty(texture, 'webkitRelativePath', { value: 'HeroProject/images/characters/page.png' });
  const selected = validateProjectSelection([project, texture]);
  assert.equal(selected.length, 2);
  assert.equal(projectFilePath(selected[1]), 'HeroProject/images/characters/page.png');
});

test("expands ZIP archives containing Spine .atlas.docx files", async () => {
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  zip.file("export/hero.json", '{"skeleton":{"spine":"4.3.26"},"bones":[{"name":"root"}]}');
  zip.file("export/hero.atlas.docx", atlas);
  zip.file("export/page.png", "fake-png");
  const bytes = await zip.generateAsync({ type: "uint8array" });
  const archive = new File([bytes], "hero-export.zip");
  const expanded = await expandSpineZipFiles([archive]);
  assert.ok(expanded.some(file => file.name === "hero.atlas.docx"));
  assert.equal((await inspectSpineRuntimeBundle(expanded)).status, "ready");
});


test('selects the atlas-matched Spine skeleton and ignores adjacent ZIP metadata JSON files', async () => {
  const json=file('skeleton.json','{"skeleton":{"spine":"4.3.26"},"bones":[{"name":"root"}]}');
  const manifest=file('manifest.json','{"project":"synthetic","version":1}');
  const animation=file('project.animation.json','{"name":"clip","duration":2}');
  const layerMap=file('source-layer-map.json','{"layers":[]}');
  const a=file('skeleton.atlas',atlas.replace('page.png','page.png'));
  const png=file('page.png','fake-png');
  const result=await inspectSpineRuntimeBundle([json,manifest,animation,layerMap,a,png]);
  assert.equal(result.status,'ready');
  assert.deepEqual(result.skeletons,['skeleton.json']);
});

test('validates an Android ZIP with a skeleton, atlas, texture and adjacent metadata JSON files', async () => {
  const { default: JSZip } = await import('jszip');
  const { expandSpineZipArchives } = await import('../src/spine-project-import.js');
  const zip = new JSZip();
  zip.file('Export/skeleton.json', '{"skeleton":{"spine":"4.3.26"},"bones":[{"name":"root"}]}');
  zip.file('Export/skeleton.atlas', atlas.replace('page.png', 'page.png'));
  zip.file('Export/images/page.png', 'fake-png');
  zip.file('Export/manifest.json', '{"project":"synthetic","version":1}');
  zip.file('Export/project.animation.json', '{"name":"clip","duration":2}');
  zip.file('Export/source-layer-map.json', '{"layers":[]}');
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  const expanded = await expandSpineZipArchives([new File([bytes], 'android-export.zip')]);
  const result = await inspectSpineRuntimeBundle(expanded);
  assert.equal(result.status, 'ready');
  assert.deepEqual(result.skeletons, ['skeleton.json']);
});
