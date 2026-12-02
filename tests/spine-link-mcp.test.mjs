import test from 'node:test';
import assert from 'node:assert/strict';
import { handler } from '../lib/spine-link-mcp.js';

function responseRecorder() {
  return {
    code: 200,
    headers: {},
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; return this; },
    status(code) { this.code = code; return this; },
    json(value) { this.body = value; return this; },
    end(value) { this.raw = value; return this; },
  };
}

function request(body, options = {}) {
  return {
    method: options.method || 'POST',
    headers: {
      authorization: options.authorization || 'Bearer slk_v1_test_personal_key',
      accept: options.accept || 'application/json, text/event-stream',
      'content-type': options.contentType || 'application/json',
      ...(options.headers || {}),
    },
    body,
  };
}

async function invoke(body, options = {}) {
  const res = responseRecorder();
  await handler(request(body, options), res);
  return res;
}

const statusPayload = {
  ok: true,
  id: 'agent-' + 'a'.repeat(32),
  state: 'ready',
  format: 'runtime',
  conversionStatus: 'ready',
  webmStatus: 'pending',
  animations: ['idle', 'walk'],
  pageUrl: 'https://spine-link.vercel.app/p/agent-' + 'a'.repeat(32),
};

test('MCP initialize negotiates a supported protocol version without exposing credentials', async () => {
  const res = await invoke({
    jsonrpc: '2.0', id: 1, method: 'initialize',
    params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } },
  });
  assert.equal(res.code, 200);
  assert.equal(res.body.result.protocolVersion, '2025-11-25');
  assert.deepEqual(res.body.result.capabilities.tools, { listChanged: false });
  assert.equal(res.body.result.serverInfo.name, 'spine-link');
  assert.equal(res.headers['mcp-protocol-version'], '2025-11-25');
});

test('tools/list exposes only read-only ping and job-status tools', async () => {
  const res = await invoke({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.equal(res.code, 200);
  assert.deepEqual(res.body.result.tools.map(tool => tool.name), [
    'spine_link_ping', 'spine_link_get_job_status',
  ]);
  assert(res.body.result.tools.every(tool => tool.annotations?.readOnlyHint === true));
});

test('ping tool validates a personal key using the existing Agent REST API', async t => {
  const oldFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = oldFetch; });
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    return { ok: true, status: 200, json: async () => ({
      ok: true, authenticated: true, scope: 'publish', keyType: 'personal',
    }) };
  };
  const res = await invoke({
    jsonrpc: '2.0', id: 3, method: 'tools/call',
    params: { name: 'spine_link_ping', arguments: {} },
  });
  assert.equal(res.code, 200);
  assert.equal(res.body.result.isError, undefined);
  assert.deepEqual(res.body.result.structuredContent, {
    authenticated: true, scope: 'publish', keyType: 'personal',
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://spine-link.vercel.app/api/agent-animation');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer slk_v1_test_personal_key');
  assert.equal(JSON.stringify(res.body).includes('slk_v1_test_personal_key'), false);
});

test('status tool revalidates personal key then maps only the status action', async t => {
  const oldFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = oldFetch; });
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    if (calls.length === 1) return { ok: true, status: 200, json: async () => ({
      ok: true, authenticated: true, scope: 'publish', keyType: 'personal',
    }) };
    return { ok: true, status: 200, json: async () => statusPayload };
  };
  const jobToken = 'signed-job-token-not-for-output';
  const res = await invoke({
    jsonrpc: '2.0', id: 4, method: 'tools/call',
    params: { name: 'spine_link_get_job_status', arguments: { jobToken } },
  });
  assert.equal(res.code, 200);
  assert.deepEqual(res.body.result.structuredContent, {
    id: statusPayload.id,
    state: 'ready',
    format: 'runtime',
    conversionStatus: 'ready',
    webmStatus: 'pending',
    animations: ['idle', 'walk'],
    pageUrl: statusPayload.pageUrl,
  });
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].body, { action: 'status', jobToken });
  assert.equal(JSON.stringify(res.body).includes(jobToken), false);
});

test('MCP rejects admin/master keys even when upstream ping accepts them', async t => {
  const oldFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = oldFetch; });
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return { ok: true, status: 200, json: async () => ({
      ok: true, authenticated: true, scope: 'publish', keyType: 'admin',
    }) };
  };
  const res = await invoke({
    jsonrpc: '2.0', id: 5, method: 'tools/call',
    params: { name: 'spine_link_ping', arguments: {} },
  });
  assert.equal(res.code, 200);
  assert.equal(res.body.result.isError, true);
  assert.equal(res.body.result.structuredContent.code, 'AUTHENTICATION_REQUIRED');
  assert.equal(calls, 1);
});

test('invalid status arguments fail before upstream dispatch', async t => {
  const oldFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = oldFetch; });
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw new Error('must not call upstream'); };
  const res = await invoke({
    jsonrpc: '2.0', id: 6, method: 'tools/call',
    params: { name: 'spine_link_get_job_status', arguments: { id: '../escape', collection: 'library_02', extra: true } },
  });
  assert.equal(res.body.result.isError, true);
  assert.equal(res.body.result.structuredContent.code, 'INVALID_ARGUMENT');
  assert.equal(calls, 0);
});

test('upstream authorization failures become safe MCP tool errors', async t => {
  const oldFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = oldFetch; });
  globalThis.fetch = async () => ({ ok: false, status: 401, json: async () => ({ error: 'secret details must not leak' }) });
  const res = await invoke({
    jsonrpc: '2.0', id: 7, method: 'tools/call',
    params: { name: 'spine_link_ping', arguments: {} },
  });
  assert.equal(res.body.result.isError, true);
  assert.equal(res.body.result.structuredContent.code, 'AUTHENTICATION_REQUIRED');
  assert.equal(JSON.stringify(res.body).includes('secret details'), false);
});

test('MCP endpoint rejects GET and unsupported content negotiation', async () => {
  const get = await invoke({}, { method: 'GET' });
  assert.equal(get.code, 405);
  const accept = await invoke({ jsonrpc: '2.0', id: 8, method: 'ping' }, { accept: 'application/json' });
  assert.equal(accept.code, 406);
});


test('older supported MCP protocol version is negotiated consistently', async () => {
  const res = await invoke({
    jsonrpc: '2.0', id: 9, method: 'initialize',
    params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'legacy-test', version: '1' } },
  });
  assert.equal(res.body.result.protocolVersion, '2025-06-18');
  assert.equal(res.headers['mcp-protocol-version'], '2025-06-18');
});

test('initialized notification returns HTTP 202 without a JSON-RPC body', async () => {
  const res = await invoke({ jsonrpc: '2.0', method: 'notifications/initialized' });
  assert.equal(res.code, 202);
});

test('requests without a JSON-RPC id are rejected unless they are notifications', async () => {
  const res = await invoke({ jsonrpc: '2.0', method: 'tools/list' });
  assert.equal(res.code, 400);
  assert.equal(res.body.error.code, -32600);
});
