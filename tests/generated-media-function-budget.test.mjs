import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const root = new URL('../', import.meta.url);
const config = JSON.parse(fs.readFileSync(new URL('vercel.json', root), 'utf8'));

test('disabled generated thumbnail and WebM routes share one serverless function', () => {
  const thumbnail = config.rewrites.find(item =>
    item.source === '/assets/library/:id/generated-preview.webp');
  const webm = config.rewrites.find(item =>
    item.source === '/assets/library/:id/generated-preview.webm');

  assert.equal(
    thumbnail?.destination,
    '/api/github-generated-preview-webm?id=:id&format=thumbnail',
  );
  assert.equal(
    webm?.destination,
    '/api/github-generated-preview-webm?id=:id',
  );
  assert.equal(fs.existsSync(new URL('api/github-generated-thumbnail.js', root)), false);
});
