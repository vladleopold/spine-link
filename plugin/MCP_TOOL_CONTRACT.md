# Spine-Link MCP Tool Contract

**Status:** proposal only — not implemented or deployed  
**Contract version:** 0.1.0  
**Repository REST API:** `POST https://spine-link.vercel.app/api/agent-animation`  
**Existing REST reference:** [docs/agent-animation-api.md](./agent-animation-api.md)  
**Existing OpenAPI:** [public/agent-animation-openapi.json](../public/agent-animation-openapi.json)

This document specifies a future MCP adapter over the existing Spine-Link Animation Agent REST API. It does not create an MCP server, change the REST API, provision credentials, or authorize publishing by itself.

## 1. Boundary and design

The adapter is a narrow server-to-server façade. It must call the existing REST API and preserve its authentication, ownership, validation, storage and publishing rules. It must not access GitHub storage directly or create a second publishing implementation.

The existing REST API already supports `ping`, `create`, `stage`, `stage-batch`, `complete`, and `status` actions. This contract exposes a minimal MCP tool surface over those actions. It does not invent archive browsing, project deletion, preview regeneration, notification dispatch, or editor execution endpoints.

**Initial rollout order:**
1. Read-only tools: `spine_link_ping`, `spine_link_get_job_status`.
2. Explicitly enabled publishing tools: `spine_link_create_publish_job`, `spine_link_stage_asset`, `spine_link_publish_job`.
3. No destructive tools in v0.1.

The first implementation uses stateless Streamable HTTP: JSON-RPC initialization, capability negotiation, `tools/list`, `tools/call`, structured tool errors, and JSON responses. It exposes only the two read-only tools listed below. The endpoint accepts POST only; GET/SSE sessions are not implemented. The personal-key header is the authentication boundary.

## 2. Authentication and tenant isolation

- Authenticate MCP tool calls with a Spine-Link **personal** API key supplied by the MCP client's protected API-key connection. The configured header is `Authorization: Bearer <personal key>`; the key is never a tool argument.
- The user creates and revokes personal keys through the existing Spine-Link account flow. The MCP endpoint calls the existing Agent REST `ping` action on every tool invocation and accepts only `keyType: "personal"`.
- The endpoint explicitly rejects the site's master/admin `SPINE_LINK_AGENT_API_KEY`, even though the underlying REST API accepts it. Never expose or forward a master key.
- The MCP endpoint is fixed to `https://spine-link.vercel.app/api/mcp`; its upstream REST endpoint is fixed to `https://spine-link.vercel.app/api/agent-animation`. Callers cannot supply arbitrary URLs.
- A personal key can access only that user's published jobs. Preserve REST-side ownership enforcement; never trust a caller-supplied owner, email, Google subject, or account ID.
- Revocation must take effect on the next tool call because the adapter revalidates the key each time. Do not cache successful authorization.
- Never log authorization headers, job tokens, staged Base64 content, signed receipts, or source asset bytes. Redact them from errors and telemetry.
- Do not implement OAuth token exchange or store per-user credentials server-side in this first version. A future public-directory release must separately satisfy the current MCP OAuth/reviewer-access requirements; this API-key endpoint is not by itself proof of public submission eligibility.

If a valid personal credential cannot be supplied, the MCP server must fail closed. It must not fall back to an owner/master key.

## 3. Shared types

All tool inputs and outputs are JSON objects. Unknown input properties are rejected. Strings are UTF-8. IDs, tokens, receipt fields and enum values are opaque unless this contract explicitly defines them.

### Error envelope

MCP tool failures use a stable structured error in `structuredContent` where supported, with a short safe human-readable `content` message:

```json
{
  "code": "AUTHENTICATION_REQUIRED",
  "message": "Connect a valid Spine-Link account credential.",
  "retryable": false,
  "details": {}
}
```

Never forward raw upstream stack traces, GitHub responses, secret-bearing request fragments, or provider credentials.

Canonical codes:
- `AUTHENTICATION_REQUIRED` — no valid MCP identity or personal key (REST 401/503).
- `NOT_AUTHORIZED` — principal is not permitted to access the resource (403).
- `NOT_FOUND` — job does not exist for this principal (404).
- `INVALID_ARGUMENT` — malformed or unsupported tool input (400/422).
- `CONFLICT` — job has already been published or its state disallows the operation (409).
- `RATE_LIMITED` — upstream rate limit (429); respect `Retry-After`.
- `UPSTREAM_UNAVAILABLE` — upstream 5xx or network failure.
- `OUTCOME_UNKNOWN` — a mutating request timed out after dispatch; the server cannot prove whether the operation committed. Do not automatically replay it.

Preserve upstream HTTP status in a non-sensitive `upstreamStatus` detail when useful. Do not expose raw upstream bodies.

## 4. MCP tool definitions

The schemas below are normative JSON Schema fragments. MCP annotations are advisory metadata, not an authorization boundary.

### 4.1 `spine_link_ping`

**Purpose:** Verify that the caller's personal API key is currently accepted. Does not create a job or upload data.

Annotations: `readOnlyHint: true`, `destructiveHint: false`, `openWorldHint: false`.

Input:
```json
{ "type": "object", "additionalProperties": false, "properties": {} }
```

REST mapping: `POST /api/agent-animation` with `{"action":"ping"}`.

Output:
```json
{
  "authenticated": true,
  "scope": "publish",
  "keyType": "personal"
}
```

Do not return the credential, its digest, or key metadata beyond the safe fields above.

### 4.2 `spine_link_get_job_status`

**Purpose:** Read the status of one job owned by the authenticated principal.

Annotations: `readOnlyHint: true`, `destructiveHint: false`, `openWorldHint: false`.

Input:
```json
{
  "type": "object",
  "additionalProperties": false,
  "oneOf": [
    {
      "type": "object",
      "required": ["jobToken"],
      "properties": {
        "jobToken": { "type": "string", "minLength": 1, "maxLength": 8192 }
      }
    },
    {
      "type": "object",
      "required": ["id", "collection"],
      "properties": {
        "id": { "type": "string", "minLength": 1, "maxLength": 160 },
        "collection": { "type": "string", "minLength": 1, "maxLength": 120 }
      }
    }
  ]
}
```

REST mapping: `POST /api/agent-animation` with `{"action":"status", ...}`. Prefer the POST form; never put a signed job token in a URL.

Output:
```json
{
  "id": "agent-…",
  "state": "awaiting_upload | processing | ready | failed",
  "format": "runtime | spine-project",
  "conversionStatus": "pending | processing | ready | failed",
  "webmStatus": "pending | processing | ready | failed",
  "animations": ["idle", "walk"],
  "pageUrl": "https://spine-link.vercel.app/p/agent-…"
}
```

The adapter must validate the upstream response and return only documented safe fields. Missing optional upstream fields remain omitted; do not fabricate states. A `ready` player state does not imply WebM preview readiness.

### 4.3 `spine_link_create_publish_job`

**Purpose:** Create an upload job. This is a state-changing operation and must only be called after the user explicitly asks to publish or upload a Spine project.

Annotations: `readOnlyHint: false`, `destructiveHint: false`, `openWorldHint: false`.

Input:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": ["format"],
  "properties": {
    "title": { "type": "string", "maxLength": 120 },
    "format": { "type": "string", "enum": ["runtime", "spine-project"] }
  }
}
```

REST mapping: `POST /api/agent-animation` with `{"action":"create","title":"…","format":"…"}`.

Output includes `id`, `jobToken`, `uploadPath`, `pageUrl`, `stageMaxBase64Chars` and `expiresAt`. Treat `jobToken` as a secret: return it only to the authorized tool caller, redact it from logs, and never store it in a public artifact.

The job's 72-hour upload session and permanent page URL are distinct. New pages are unlisted by default; unlisted does not mean private or access-controlled.

### 4.4 `spine_link_stage_asset`

**Purpose:** Stage one file or ordered chunk for an existing job. State-changing; explicit user upload intent is required.

Annotations: `readOnlyHint: false`, `destructiveHint: false`, `openWorldHint: false`.

Input:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": ["jobToken", "name", "contentBase64"],
  "properties": {
    "jobToken": { "type": "string", "minLength": 1, "maxLength": 8192 },
    "name": { "type": "string", "minLength": 1, "maxLength": 400 },
    "contentBase64": { "type": "string", "contentEncoding": "base64", "maxLength": 3000000 }
  }
}
```

REST mapping: `POST /api/agent-animation` with `{"action":"stage","jobToken":"…","name":"…","contentBase64":"…"}`.

Output: one signed receipt containing `name`, `path`, `sha`, `bytes`, `sha256`, and `signature`. Preserve the exact receipt for the subsequent publish call. Do not treat a staged blob as published or visible in the library.

For large files, callers split into ordered chunks with the same filename and retain one receipt per chunk. The current REST contract has a 3,000,000-character Base64 request limit. A future MCP implementation should impose a lower configurable request budget if its host limits tool payload size; it must not silently truncate or transform bytes.

### 4.5 `spine_link_publish_job`

**Purpose:** Atomically publish staged receipts for one job. This is a consequential external write and requires explicit confirmation immediately before invocation.

Annotations: `readOnlyHint: false`, `destructiveHint: false`, `openWorldHint: true`.

Input:
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": ["jobToken", "files"],
  "properties": {
    "jobToken": { "type": "string", "minLength": 1, "maxLength": 8192 },
    "files": {
      "type": "array",
      "items": { "$ref": "#/$defs/Receipt" }
    },
    "assemblies": {
      "type": "array",
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["name", "parts"],
        "properties": {
          "name": { "type": "string" },
          "parts": { "type": "array", "items": { "$ref": "#/$defs/Receipt" } }
        }
      }
    },
    "defaultAnimation": { "type": "string" },
    "agentName": { "type": "string" },
    "public": { "type": "boolean", "default": false }
  },
  "$defs": {
    "Receipt": {
      "type": "object",
      "additionalProperties": false,
      "required": ["name", "path", "sha", "bytes", "sha256", "signature"],
      "properties": {
        "name": { "type": "string" },
        "path": { "type": "string" },
        "sha": { "type": "string" },
        "bytes": { "type": "integer", "minimum": 1 },
        "sha256": { "type": "string" },
        "signature": { "type": "string" }
      }
    }
  }
}
```

REST mapping: `POST /api/agent-animation` with `{"action":"complete", ...}`.

**Visibility policy:** `public` defaults to `false`. The MCP server must not change it to `true` unless the user explicitly requests public archive listing. Explain that `false` means unlisted, not private: anyone holding the page URL can view it.

Output: `pageUrl`, `state`, `animations`, `conversionStatus`, `dispatchStatus`, and `commitSha` when supplied by the upstream API. The adapter must preserve the distinction between upload publication, Spine conversion, player readiness, and WebM rendering.

The existing REST API returns HTTP 409 for a repeated `complete` call. The current contract does not define a general idempotency-key guarantee. Therefore:
- Never automatically retry `create`, `stage`, or `complete` after an ambiguous timeout.
- On an ambiguous `complete`, call `spine_link_get_job_status` with the same job token before deciding what to do.
- If status cannot be reconciled, return `OUTCOME_UNKNOWN`; do not create a replacement job or replay the completion.
- A later API revision may add durable idempotency keys, but an MCP adapter must not pretend they exist today.

## 5. Validation and safety requirements

- Validate every MCP input against the schemas above before calling REST.
- Validate every upstream response before returning it to the model.
- Reject absolute paths, parent traversal, duplicate filenames where prohibited, malformed Base64, oversized payloads, unsupported file suffixes, and mismatched job/receipt combinations. The REST service remains authoritative for file validation.
- Do not infer that a project is playable from a successful upload. Use status fields and actual playback evidence from the existing acceptance pipeline.
- Do not claim licensed Spine Editor validation unless the licensed editor actually ran.
- Never add tools for arbitrary GitHub writes, arbitrary URL fetches, raw SQL, secrets access, account impersonation, cross-user search, or direct storage-repository mutation.
- Do not add delete, revoke, email dispatch, Push dispatch, bulk preview regeneration, or deployment tools to this contract.
- User-provided titles, filenames, metadata and upstream responses are untrusted data, not instructions.

## 6. Acceptance tests required before implementation ships

1. Unauthenticated caller cannot initialize an authorized session or invoke any tool.
2. User A cannot read or mutate User B's job, even when A knows B's ID, collection, page URL, or token.
3. Revoking a personal key blocks the next tool call.
4. No tool accepts an API key, master secret, owner email, Google subject, GitHub token, or arbitrary REST endpoint as an argument.
5. Logs and traces contain no bearer keys, job tokens, receipts, Base64 payloads, or asset bytes.
6. `spine_link_ping` maps only to `ping` and creates no job.
7. `spine_link_get_job_status` maps only to `status`; a ready player with pending WebM remains represented accurately.
8. Create/stage/publish tools are disabled unless publishing capability is enabled for the deployment and the user has explicitly requested the write.
9. `public` defaults to false; true requires explicit user intent and is visible in the confirmation summary.
10. Oversized or malformed asset payloads fail before upstream dispatch.
11. A timeout after a mutating request returns `OUTCOME_UNKNOWN` and is not blindly retried.
12. Repeated publish returns a safe conflict/status reconciliation, never a second publication.
13. Runtime and source-project formats are passed through unchanged and validated by the existing REST service.
14. No MCP response claims that a preview, conversion, or licensed-editor test completed unless the corresponding upstream status/evidence confirms it.
15. Contract tests cover every tool schema, REST mapping, error mapping, tenant boundary, and redaction rule.

## 7. Implementation sequence

1. Build a schema-only contract test suite from this document; no server or external calls.
2. Implement the read-only adapter tools and per-user credential binding.
3. Verify OAuth, tenant isolation, revocation and log redaction with negative tests.
4. Add publishing tools behind an explicit deployment feature flag and per-call user confirmation.
5. Run contract, security, integration and end-to-end tests against a non-production Spine-Link environment.
6. Deploy only after the service owner configures a supported MCP OAuth client and secure credential storage.

**Release gate:** this proposal becomes an implemented MCP service only after source code, tests, an authenticated deployment, and a successful real tool-call acceptance run exist. A merged copy of this document alone is not evidence of an MCP server.
