import assert from 'node:assert/strict';
import test from 'node:test';

import handler, { publicProjectConversionMessage, publicProjectSourceImageHtml, shouldRenderSpineProjectStatusPage } from '../api/github-preview.js';

function createResponse() {
  const headers = new Map();
  return {
    headers,
    headersSent: false,
    statusCode: 0,
    body: '',
    setHeader(name, value) {
      headers.set(String(name).toLowerCase(), String(value));
      return this;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    send(body) {
      this.body = String(body ?? '');
      this.headersSent = true;
      return this;
    },
    end(body = '') {
      this.body = String(body);
      this.headersSent = true;
      return this;
    },
  };
}

async function withPreviewEnvironment(run) {
  const previousFetch = globalThis.fetch;
  const previousError = console.error;
  const previous = {
    token: process.env.GITHUB_TOKEN,
    owner: process.env.GITHUB_OWNER,
    repo: process.env.GITHUB_REPO,
  };
  delete process.env.GITHUB_TOKEN;
  process.env.GITHUB_OWNER = 'vladleopold';
  process.env.GITHUB_REPO = 'spine';
  console.error = () => {};
  try {
    await run();
  } finally {
    globalThis.fetch = previousFetch;
    console.error = previousError;
    if (previous.token === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = previous.token;
    if (previous.owner === undefined) delete process.env.GITHUB_OWNER;
    else process.env.GITHUB_OWNER = previous.owner;
    if (previous.repo === undefined) delete process.env.GITHUB_REPO;
    else process.env.GITHUB_REPO = previous.repo;
  }
}

test('preview upstream failures return generic no-store 503 without leaking internals', async () => {
  await withPreviewEnvironment(async () => {
    globalThis.fetch = async () => {
      throw new Error('PRIVATE_TOKEN_OR_INTERNAL_PATH');
    };
    const response = createResponse();
    await handler({
      method: 'GET',
      query: { path: 'library_02/preview-error-probe-unique/preview.html' },
      headers: { host: 'spine-link.vercel.app' },
    }, response);

    assert.equal(response.statusCode, 503);
    assert.equal(response.body, 'Preview temporarily unavailable');
    assert.equal(response.headers.get('cache-control')?.includes('no-store'), true);
    assert.equal(response.headers.get('retry-after'), '30');
    assert.equal(response.body.includes('PRIVATE_TOKEN_OR_INTERNAL_PATH'), false);
  });
});

test('private-repository configuration failures do not disclose token requirements', async () => {
  const previousFetch = globalThis.fetch;
  const previousError = console.error;
  const previous = {
    token: process.env.GITHUB_TOKEN,
    owner: process.env.GITHUB_OWNER,
    repo: process.env.GITHUB_REPO,
  };
  delete process.env.GITHUB_TOKEN;
  process.env.GITHUB_OWNER = 'private-owner';
  process.env.GITHUB_REPO = 'private-repo';
  globalThis.fetch = async () => {
    throw new Error('fetch must not run without private-repository credentials');
  };
  console.error = () => {};
  try {
    const response = createResponse();
    await handler({
      method: 'GET',
      query: { entry: 'private-preview-probe' },
      headers: { host: 'spine-link.vercel.app' },
    }, response);

    assert.equal(response.statusCode, 503);
    assert.equal(response.body, 'Preview temporarily unavailable');
    assert.equal(response.body.includes('GITHUB_TOKEN'), false);
    assert.equal(response.headers.get('cache-control')?.includes('no-store'), true);
  } finally {
    globalThis.fetch = previousFetch;
    console.error = previousError;
    if (previous.token === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = previous.token;
    if (previous.owner === undefined) delete process.env.GITHUB_OWNER;
    else process.env.GITHUB_OWNER = previous.owner;
    if (previous.repo === undefined) delete process.env.GITHUB_REPO;
    else process.env.GITHUB_REPO = previous.repo;
  }
});

test('method errors are also marked no-store', async () => {
  const response = createResponse();
  await handler({ method: 'POST', query: {}, headers: { host: 'spine-link.vercel.app' } }, response);
  assert.equal(response.statusCode, 405);
  assert.equal(response.headers.get('cache-control')?.includes('no-store'), true);
});


test('publicly explains aggregate missing-atlas validation without exposing attachment paths', () => {
  const message = publicProjectConversionMessage({
    conversionStatus: 'failed',
    conversionError: 'Runtime validation failed: 60 referenced attachment regions are missing from the atlas',
  });
  assert.equal(
    message,
    'The exported atlas is missing 60 referenced texture regions. Re-upload the original .spine project with the complete images/ sequence frames.',
  );
  assert.doesNotMatch(message, /FX_1|TURBOSTARS|test_TURBOSTARS/);
});

test('public conversion errors remain generic unless they match the safe aggregate atlas diagnostic', () => {
  const message = publicProjectConversionMessage({
    conversionStatus: 'failed',
    conversionError: 'Runtime validation failed at library_02/private-name/FX_1/secret.png',
  });
  assert.equal(
    message,
    'Automatic Spine Editor export is not configured or failed. The source project and images have been preserved.',
  );
  assert.doesNotMatch(message, /library_02|private-name|FX_1|secret/);
});

test('publicly explains missing source image assets without exposing paths', () => {
  const message = publicProjectConversionMessage({
    conversionStatus: 'failed',
    conversionError: 'Runtime validation failed: 205 source image files are missing',
  });
  assert.equal(
    message,
    'The project references 205 source images that were not uploaded. Re-upload the complete images/ folder, preserving its subfolders.',
  );
  assert.doesNotMatch(message, /baozha|daoguang|library_02|YanShi_003/);
});

test('public project conversion message keeps waiting and ready states distinct', () => {
  assert.equal(
    publicProjectConversionMessage({conversionStatus:'pending'}),
    'Project uploaded. Waiting for Spine Editor 4.3.26 export.',
  );
  assert.equal(
    publicProjectConversionMessage({conversionStatus:'ready'}),
    'Spine export is marked ready, but its runtime assets were not found.',
  );
});


test('source-only Spine project page renders a safe static texture preview', () => {
  const html = publicProjectSourceImageHtml(
    'https://spine-link.vercel.app',
    'library_02/YanShi_003_fanji-2026-11-27T02-08-50-459Z',
    {
      id: 'YanShi_003_fanji-2026-11-27T02-08-50-459Z',
      projectFile: 'YanShi_003_fanji.spine',
      uploadedAt: '2026-11-27T02:08:50.459Z',
      files: [
        'YanShi_003_fanji.spine',
        'images/YanShi_003_fanji.png',
        'images/other-texture.webp',
      ],
    },
    'YanShi_003_fanji',
  );

  assert.match(html, /<img[^>]+src="https:\/\/spine-link\.vercel\.app\/assets\/library_02\/YanShi_003_fanji-2026-11-27T02-08-50-459Z\/images\/YanShi_003_fanji\.png\?v=/);
  assert.match(html, /Static source texture preview/);
  assert.match(html, /not an animated Spine player/i);
});

test('source preview refuses texture paths outside images and traversal segments', () => {
  const html = publicProjectSourceImageHtml(
    'https://spine-link.vercel.app',
    'library_02/YanShi_003_fanji-2026-11-27T02-08-50-459Z',
    {
      projectFile: 'YanShi_003_fanji.spine',
      files: [
        '../private.png',
        'images/../../private.png',
        'outside/hidden.png',
      ],
    },
    'YanShi_003_fanji',
  );

  assert.equal(html, '');
});


test('failed project conversion stays on its diagnostic page when partial export assets exist', () => {
  const entry = {
    sourceKind: 'spine-project',
    conversionStatus: 'failed',
    conversionError: 'Runtime validation failed: 60 referenced attachment regions are missing from the atlas',
    files: ['Test_Marchenko.spine', 'export/Test.json', 'export/Test_Marchenko.atlas', 'export/Test_Marchenko.png'],
  };
  const partialSets = [{ skeletonVersion: '4.3.26', jsonUrl: '/assets/export/Test.json', atlas: '/assets/export/Test_Marchenko.atlas' }];
  assert.equal(shouldRenderSpineProjectStatusPage(entry, partialSets), true);
  assert.equal(publicProjectConversionMessage(entry),
    'The exported atlas is missing 60 referenced texture regions. Re-upload the original .spine project with the complete images/ sequence frames.');
});

test('ready project uses the player when its complete runtime set is present', () => {
  const entry = { sourceKind: 'spine-project', conversionStatus: 'ready' };
  assert.equal(shouldRenderSpineProjectStatusPage(entry, [{ jsonUrl: '/assets/export/project.json', atlas: '/assets/export/project.atlas' }]), false);
});

test('ready project without runtime sets still keeps the source download diagnostic', () => {
  const entry = { sourceKind: 'spine-project', conversionStatus: 'ready' };
  assert.equal(shouldRenderSpineProjectStatusPage(entry, []), true);
});

test('uploading Spine projects remain in the waiting state', () => {
  const entry = { sourceKind: 'spine-project', conversionStatus: 'uploading' };
  assert.equal(shouldRenderSpineProjectStatusPage(entry, []), true);
  assert.equal(publicProjectConversionMessage(entry),
    'Project uploaded. Waiting for Spine Editor 4.3.26 export.');
});
