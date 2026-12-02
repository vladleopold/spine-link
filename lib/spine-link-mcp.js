import { Buffer } from 'node:buffer';

const ENDPOINT = 'https://spine-link.vercel.app/api/agent-animation';
const PROTOCOL_VERSIONS = new Set(['2025-11-25', '2025-06-18', '2025-03-26']);
const MAX_REQUEST_BYTES = 64 * 1024;
const JOB_ID = /^agent-[0-9a-f]{32}$/;
const COLLECTION = /^library_\d{2,4}$/;
const JOB_TOKEN = /^[A-Za-z0-9_.-]{1,8192}$/;

const TOOL_DEFINITIONS = [
  {
    name: 'spine_link_ping',
    description: 'Verify that the caller personal Spine-Link API key is currently valid. Does not create or modify a project.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 'spine_link_get_job_status',
    description: 'Read the status of a Spine-Link job owned by the authenticated personal API key. A ready player does not imply that its WebM preview is ready.',
    inputSchema: {
      type: 'object',
      properties: {
        jobToken: { type: 'string', minLength: 1, maxLength: 8192 },
        id: { type: 'string', pattern: '^agent-[0-9a-f]{32}$' },
        collection: { type: 'string', pattern: '^library_\\d{2,4}$' },
      },
      oneOf: [
        { required: ['jobToken'], not: { anyOf: [{ required: ['id'] }, { required: ['collection'] }] } },
        { required: ['id', 'collection'], not: { required: ['jobToken'] } },
      ],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
];

function setHeaders(response, request) {
  response.setHeader('Cache-Control', 'no-store, max-age=0');
  response.setHeader('Pragma', 'no-cache');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  const requestedVersion = String(request.headers?.['mcp-protocol-version'] || '');
  response.setHeader('MCP-Protocol-Version', PROTOCOL_VERSIONS.has(requestedVersion) ? requestedVersion : '2025-11-25');
}

function json(response, status, body) {
  return response.status(status).json(body);
}

function rpcError(id, code, message) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } };
}

function toolError(code, message, retryable = false) {
  const data = { code, message, retryable };
  return {
    isError: true,
    structuredContent: data,
    content: [{ type: 'text', text: message }],
  };
}

function toolSuccess(value) {
  return {
    structuredContent: value,
    content: [{ type: 'text', text: JSON.stringify(value) }],
  };
}

function safeUpstreamError(status) {
  if (status === 401) return ['AUTHENTICATION_REQUIRED', 'Connect a valid Spine-Link personal API key.', false];
  if (status === 403) return ['NOT_AUTHORIZED', 'This key cannot access the requested project.', false];
  if (status === 404) return ['NOT_FOUND', 'The requested project was not found for this key.', false];
  if (status === 400 || status === 422) return ['INVALID_ARGUMENT', 'Spine-Link rejected the request arguments.', false];
  if (status === 409) return ['CONFLICT', 'The requested operation conflicts with the current project state.', false];
  if (status === 429) return ['RATE_LIMITED', 'Spine-Link rate limit reached. Retry after the indicated interval.', true];
  if (status >= 500) return ['UPSTREAM_UNAVAILABLE', 'Spine-Link is temporarily unavailable.', true];
  return ['UPSTREAM_UNAVAILABLE', 'Spine-Link request failed.', false];
}

async function callAgentApi(apiKey, payload) {
  let upstream;
  try {
    upstream = await fetch(ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + apiKey,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw Object.assign(new Error('Spine-Link is temporarily unavailable.'), {
      code: 'UPSTREAM_UNAVAILABLE', retryable: true,
    });
  }

  let data = null;
  try { data = await upstream.json(); } catch {}
  if (!upstream.ok) {
    const [code, message, retryable] = safeUpstreamError(upstream.status);
    throw Object.assign(new Error(message), { code, retryable, upstreamStatus: upstream.status });
  }
  if (!data || typeof data !== 'object' || Array.isArray(data) || data.ok !== true) {
    throw Object.assign(new Error('Spine-Link returned an invalid response.'), {
      code: 'UPSTREAM_UNAVAILABLE', retryable: true,
    });
  }
  return data;
}

function bearerFrom(request) {
  const match = String(request.headers?.authorization || '').match(/^Bearer ([^\s]+)$/i);
  return match?.[1] || '';
}

function parseBody(request) {
  let body = request.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { throw Object.assign(new Error('Request body must be valid JSON.'), { rpcCode: -32700 }); }
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw Object.assign(new Error('Request body must be one JSON-RPC object.'), { rpcCode: -32600 });
  }
  let size;
  try { size = Buffer.byteLength(JSON.stringify(body), 'utf8'); } catch {
    throw Object.assign(new Error('Request body is not serializable JSON.'), { rpcCode: -32600 });
  }
  if (size > MAX_REQUEST_BYTES) throw Object.assign(new Error('Request body exceeds the 64 KiB limit.'), { httpStatus: 413, rpcCode: -32600 });
  return body;
}

function validateStatusArguments(args) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return false;
  const keys = Object.keys(args);
  if (keys.some(key => !['jobToken', 'id', 'collection'].includes(key))) return false;
  if (typeof args.jobToken === 'string' && JOB_TOKEN.test(args.jobToken) && !('id' in args) && !('collection' in args)) return true;
  return typeof args.id === 'string' && JOB_ID.test(args.id) &&
    typeof args.collection === 'string' && COLLECTION.test(args.collection) &&
    !('jobToken' in args);
}

async function runTool(name, args, apiKey) {
  if (name === 'spine_link_ping') {
    if (!args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).length) {
      return toolError('INVALID_ARGUMENT', 'spine_link_ping accepts no arguments.');
    }
    const auth = await callAgentApi(apiKey, { action: 'ping' });
    if (auth.keyType !== 'personal') {
      return toolError('AUTHENTICATION_REQUIRED', 'MCP access requires a personal Spine-Link API key.');
    }
    return toolSuccess({ authenticated: true, scope: 'publish', keyType: 'personal' });
  }

  if (name === 'spine_link_get_job_status') {
    if (!validateStatusArguments(args)) {
      return toolError('INVALID_ARGUMENT', 'Provide either jobToken, or both a valid id and collection.');
    }
    const auth = await callAgentApi(apiKey, { action: 'ping' });
    if (auth.keyType !== 'personal') {
      return toolError('AUTHENTICATION_REQUIRED', 'MCP access requires a personal Spine-Link API key.');
    }
    const query = args.jobToken
      ? { action: 'status', jobToken: args.jobToken }
      : { action: 'status', id: args.id, collection: args.collection };
    const result = await callAgentApi(apiKey, query);
    const value = {
      id: result.id,
      state: result.state,
      format: result.format,
      conversionStatus: result.conversionStatus,
      webmStatus: result.webmStatus,
      animations: Array.isArray(result.animations)
        ? result.animations.slice(0, 150).filter(item => typeof item === 'string').map(item => item.slice(0, 120))
        : [],
      pageUrl: typeof result.pageUrl === 'string' && /^https:\/\/spine-link\.vercel\.app\/p\/agent-[0-9a-f]{32}$/.test(result.pageUrl)
        ? result.pageUrl
        : undefined,
    };
    return toolSuccess(Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)));
  }

  return toolError('INVALID_ARGUMENT', 'Unknown Spine-Link tool.');
}

export async function handler(request, response) {
  setHeaders(response, request);
  if (request.method !== 'POST') {
    response.setHeader('Allow', 'POST');
    return json(response, 405, { error: 'Method not allowed' });
  }

  const contentType = String(request.headers?.['content-type'] || '');
  if (!/^application\\/json(?:\\s*;|$)/i.test(contentType)) {
    return json(response, 415, { error: 'Content-Type must be application/json.' });
  }
  const accept = String(request.headers?.accept || '');
  if (!/application\\/json/i.test(accept) || !/text\\/event-stream/i.test(accept)) {
    return json(response, 406, { error: 'Accept must include application/json and text/event-stream.' });
  }

  let message;
  try {
    message = parseBody(request);
  } catch (error) {
    const status = Number(error?.httpStatus) || 400;
    return json(response, status, rpcError(null, Number(error?.rpcCode) || -32600, error.message));
  }

  if (message.jsonrpc !== '2.0' || typeof message.method !== 'string' ||
      (message.id !== undefined && !['string', 'number'].includes(typeof message.id)) ||
      (message.id === undefined && !message.method.startsWith('notifications/'))) {
    return json(response, 400, rpcError(message.id, -32600, 'Invalid JSON-RPC request.'));
  }

  if (message.method.startsWith('notifications/')) {
    if (message.id !== undefined) return json(response, 400, rpcError(message.id, -32600, 'Notifications must not include an id.'));
    return response.status(202).end();
  }

  if (message.method === 'initialize') {
    const requested = message.params?.protocolVersion;
    const version = PROTOCOL_VERSIONS.has(requested) ? requested : '2025-11-25';
    response.setHeader('MCP-Protocol-Version', version);
    return json(response, 200, {
      jsonrpc: '2.0',
      id: message.id,
      result: {
        protocolVersion: version,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'spine-link', version: '0.1.0' },
      },
    });
  }

  if (message.method === 'ping') {
    return json(response, 200, { jsonrpc: '2.0', id: message.id, result: {} });
  }

  if (message.method === 'tools/list') {
    return json(response, 200, { jsonrpc: '2.0', id: message.id, result: { tools: TOOL_DEFINITIONS } });
  }

  if (message.method === 'tools/call') {
    const apiKey = bearerFrom(request);
    if (!apiKey) {
      return json(response, 200, {
        jsonrpc: '2.0', id: message.id,
        result: toolError('AUTHENTICATION_REQUIRED', 'Connect a Spine-Link personal API key.'),
      });
    }
    const name = message.params?.name;
    if (typeof name !== 'string' || !['spine_link_ping', 'spine_link_get_job_status'].includes(name)) {
      return json(response, 200, rpcError(message.id, -32602, 'Unknown tool or invalid tool name.'));
    }
    try {
      const result = await runTool(name, message.params?.arguments ?? {}, apiKey);
      return json(response, 200, { jsonrpc: '2.0', id: message.id, result });
    } catch (error) {
      const code = String(error?.code || 'UPSTREAM_UNAVAILABLE');
      const messageText = code === 'UPSTREAM_UNAVAILABLE'
        ? 'Spine-Link is temporarily unavailable.'
        : String(error?.message || 'Spine-Link request failed.');
      return json(response, 200, {
        jsonrpc: '2.0', id: message.id,
        result: toolError(code, messageText, Boolean(error?.retryable)),
      });
    }
  }

  return json(response, 200, rpcError(message.id, -32601, 'Method not found.'));
}

export default handler;
