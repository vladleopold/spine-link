import assert from 'node:assert/strict';
import { sharedDownloadOptions } from '../lib/spine-download-options.js';

const formats = ['webm', 'mp4', 'mov', 'gif', 'png'].map((id) => ({ id }));
const qualities = ['high', 'medium', 'low'].map((id) => ({ id }));
const files = {
  Idle: Object.fromEntries(formats.flatMap(({ id }) => qualities.map(({ id: q }) => [`${id}-${q}`, `/Idle/${id}-${q}`]))),
  Sing_EM_1: Object.fromEntries(['webm', 'mp4'].flatMap((id) => qualities.map(({ id: q }) => [`${id}-${q}`, `/Sing_EM_1/${id}-${q}`]))),
  Sing_EM_2: Object.fromEntries(['webm', 'mp4'].flatMap((id) => qualities.map(({ id: q }) => [`${id}-${q}`, `/Sing_EM_2/${id}-${q}`]))),
};
assert.deepEqual(sharedDownloadOptions(files, formats, qualities), {
  webm: ['high', 'medium', 'low'], mp4: ['high', 'medium', 'low'],
});
assert.deepEqual(sharedDownloadOptions({ Idle: files.Idle }, formats, qualities), {
  webm: ['high', 'medium', 'low'], mp4: ['high', 'medium', 'low'], mov: ['high', 'medium', 'low'], gif: ['high', 'medium', 'low'], png: ['high', 'medium', 'low'],
});
assert.deepEqual(sharedDownloadOptions({}, formats, qualities), {});
console.log('spine download options: ok');
