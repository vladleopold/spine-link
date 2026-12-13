import test from 'node:test';
import JSZip from 'jszip';
import assert from 'node:assert/strict';
import {
  isSpineProjectFile, normalizeProjectPath, validateProjectSelection,
  rememberProjectFilePath, readDroppedProjectEntries, shouldUseSpineProjectSourceImport,
} from '../src/spine-project-import.js';

const fake = (name, webkitRelativePath='') => ({name,webkitRelativePath});
test('Spine editor project is source not runtime skeleton', () => {
  assert.equal(isSpineProjectFile(fake('hero.spine')),true);
  assert.equal(isSpineProjectFile(fake('hero.skel')),false);
});
test('images folder, nested textures, arbitrary selected root are preserved', () => {
  assert.equal(normalizeProjectPath(fake('body.png','images/character/body.png')),'images/character/body.png');
  assert.equal(normalizeProjectPath(fake('body.png','art/character/body.png')),'images/character/body.png');
  assert.equal(normalizeProjectPath(fake('body.png','body.png')),'images/body.png');
});
test('one source and images are required, duplicate destination files are rejected', () => {
  const source=fake('hero.spine'), image=fake('body.webp','images/body.webp');
  assert.deepEqual(validateProjectSelection([source,image]),[source,image]);
  assert.throws(()=>validateProjectSelection([source]),/images folder/);
  assert.throws(()=>validateProjectSelection([source,source,image]),/exactly one/);
  assert.throws(()=>validateProjectSelection([source,image,fake('body.webp','assets/body.webp')]),/Duplicate/);
});
test('directory traversal is rejected',()=>{
  assert.throws(()=>normalizeProjectPath(fake('tex.png'), 'images/../secret/tex.png'),/Invalid/);
});
test('recursive directory drop preserves tree and reads all reader pages', async()=>{
  const a=fake('torso.png'), b=fake('arm.png');
  const fileEntry=(name,file)=>({name,isFile:true,file(resolve){resolve(file)}});
  let pages=0;
  const folder={name:'images',isDirectory:true,createReader(){return {readEntries(resolve){
    resolve(pages++===0?[fileEntry('torso.png',a),
       {name:'sub',isDirectory:true,createReader(){let n=0;return{readEntries(done){done(n++===0?[fileEntry('arm.png',b)]:[])}}}}]:[]);
  }}}};
  const files=await readDroppedProjectEntries([folder]);
  assert.equal(files.length,2);
  assert.equal(normalizeProjectPath(a),'images/torso.png');
  assert.equal(normalizeProjectPath(b),'images/sub/arm.png');
});
test('remember original nested path for IndexedDB upload recovery',()=>{
  const f=fake('eye.png');
  rememberProjectFilePath(f,'images/skin/eye.png');
  assert.equal(normalizeProjectPath(f),'images/skin/eye.png');
});

test('combined .spine file and images/ directory drop keeps both parts', async () => {
  const source=fake('hero.spine'), texture=fake('body.png');
  const sourceEntry={name:'hero.spine',isFile:true,file(done){done(source)}};
  const folder={name:'images',isDirectory:true,createReader(){
    let page=0;
    return {readEntries(done){done(page++===0?[{name:'body.png',isFile:true,file(resolve){resolve(texture)}}]:[])}};
  }};
  const files=await readDroppedProjectEntries([sourceEntry,folder]);
  assert.deepEqual(validateProjectSelection(files),[source,texture]);
  assert.equal(normalizeProjectPath(texture),'images/body.png');
});


test('Android ZIP expands a Spine source and preserves nested image paths', async () => {
  const JSZip = (await import('jszip')).default;
  const zip = new JSZip();
  zip.file('Hero/Hero.spine', 'source');
  zip.file('Hero/images/body.png', new Uint8Array([1, 2, 3]));
  zip.file('Hero/images/face/eyes.webp', new Uint8Array([4, 5, 6]));
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  const archive = Object.assign(new Blob([bytes], { type: 'application/zip' }), { name: 'Hero.zip', lastModified: 1 });
  const { expandSpineZipArchives } = await import('../src/spine-project-import.js');
  const files = await expandSpineZipArchives([archive]);
  assert.deepEqual(files.map(file => file.name).sort(), ['Hero.spine', 'body.png', 'eyes.webp'].sort());
  const source = files.find(isSpineProjectFile);
  const textures = files.filter(file => file !== source);
  assert.equal(normalizeProjectPath(textures.find(file => file.name === 'body.png')), 'images/body.png');
  assert.equal(normalizeProjectPath(textures.find(file => file.name === 'eyes.webp')), 'images/face/eyes.webp');
  assert.equal(validateProjectSelection(files).length, 3);
});

test('Android ZIP ignores macOS metadata and keeps ordinary files selected alongside it', async () => {
  const JSZip = (await import('jszip')).default;
  const zip = new JSZip();
  zip.file('hero.spine', 'source');
  zip.file('images/body.png', new Uint8Array([1]));
  zip.file('__MACOSX/._body.png', 'metadata');
  zip.file('.DS_Store', 'metadata');
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  const archive = Object.assign(new Blob([bytes]), { name: 'project.zip', lastModified: 1 });
  const extra = Object.assign(new Blob(['atlas']), { name: 'notes.txt', lastModified: 1 });
  const { expandSpineZipArchives } = await import('../src/spine-project-import.js');
  const files = await expandSpineZipArchives([archive, extra]);
  assert(files.some(file => file.name === 'notes.txt'));
  assert.equal(files.length, 3);
});

test('Android ZIP rejects traversal paths and empty archives with actionable errors', async () => {
  const JSZip = (await import('jszip')).default;
  const { expandSpineZipArchives } = await import('../src/spine-project-import.js');
  const unsafe = new JSZip();
  unsafe.file('../escape.png', new Uint8Array([1]));
  const unsafeBytes = await unsafe.generateAsync({ type: 'uint8array' });
  const unsafeArchive = Object.assign(new Blob([unsafeBytes]), { name: 'unsafe.zip' });
  await assert.rejects(() => expandSpineZipArchives([unsafeArchive]), /unsafe|invalid|path/i);
  const empty = new JSZip();
  const emptyBytes = await empty.generateAsync({ type: 'uint8array' });
  const emptyArchive = Object.assign(new Blob([emptyBytes]), { name: 'empty.zip' });
  await assert.rejects(() => expandSpineZipArchives([emptyArchive]), /no supported|empty|Spine/i);
});


test('JSON + atlas runtime ZIP preserves nested texture paths and strips wrapper folder', async () => {
  const JSZip = (await import('jszip')).default;
  const zip = new JSZip();
  zip.file('Export/skeleton.json', JSON.stringify({ skeleton: {}, bones: [], animations: { idle: {} } }));
  zip.file('Export/skeleton.atlas', 'page.png\nsize: 64, 64\nformat: RGBA8888\nfilter: Linear,Linear\nrepeat: none\n');
  zip.file('Export/images/page.png', new Uint8Array([1, 2, 3]));
  zip.file('Export/images/parts/eye.webp', new Uint8Array([4, 5, 6]));
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  const archive = Object.assign(new Blob([bytes], { type: 'application/zip' }), { name: 'Android-export.zip', lastModified: 1 });
  const { expandSpineZipArchives, normalizeRuntimeBundlePath } = await import('../src/spine-project-import.js');
  const files = await expandSpineZipArchives([archive]);
  assert.deepEqual(files.map(file => normalizeRuntimeBundlePath(file, files)).sort(), [
    'images/page.png', 'images/parts/eye.webp', 'skeleton.atlas', 'skeleton.json',
  ]);
  assert.equal(files.some(file => file.name === 'skeleton.json'), true);
  assert.equal(files.some(file => file.name === 'skeleton.atlas'), true);
  assert.equal(files.filter(file => /\.(png|webp)$/i.test(file.name)).length, 2);
});

test('runtime ZIP path keeps images hierarchy when archive has no wrapper folder', async () => {
  const { normalizeRuntimeBundlePath, rememberProjectFilePath } = await import('../src/spine-project-import.js');
  const files = [
    rememberProjectFilePath(fake('skeleton.json'), 'skeleton.json'),
    rememberProjectFilePath(fake('skeleton.atlas'), 'skeleton.atlas'),
    rememberProjectFilePath(fake('body.png'), 'images/character/body.png'),
  ];
  assert.equal(normalizeRuntimeBundlePath(files[2], files), 'images/character/body.png');
});

test('ZIP selection detection recognizes Android archive filenames case-insensitively', async () => {
  const { isSpineZipArchive } = await import('../src/spine-project-import.js');
  assert.equal(isSpineZipArchive(fake('Hero.zip')), true);
  assert.equal(isSpineZipArchive(fake('Hero.ZIP')), true);
  assert.equal(isSpineZipArchive(fake('Hero.zip.backup')), false);
  assert.equal(isSpineZipArchive(fake('Hero.spine')), false);
  const homepage = await import('node:fs').then(({ readFileSync }) =>
    readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8'));
  assert.match(homepage, /selectedInput\.some\(isSpineZipArchive\)/,
    'homepage upload routing must expand selected ZIP archives before upload');
});


test('routes runtime JSON + atlas + images to runtime validation, not the .spine source importer', () => {
  const runtime = [fake('skeleton.json'), fake('skeleton.atlas'), fake('page.png', 'Export/images/page.png')];
  assert.equal(shouldUseSpineProjectSourceImport(runtime), false);
  assert.equal(shouldUseSpineProjectSourceImport([fake('hero.spine'), fake('page.png', 'images/page.png')]), true);
  assert.equal(shouldUseSpineProjectSourceImport([fake('page.png', 'images/page.png')]), true);
});
