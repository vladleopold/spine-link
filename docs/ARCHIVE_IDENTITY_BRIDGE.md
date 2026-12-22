# Spine Link → spine-archive identity bridge

Status: **signing endpoint foundation added; bridge is not active until the shared secret is configured and the archive request path consumes the assertion.** No production secret is set by this change.

## Request contract

Use the existing `POST /api/github-upload` Vercel function with JSON body:

```json
{ "action": "get-archive-identity" }
```

This action reuses an existing serverless function rather than adding a new Vercel function. It accepts identity only from the signed `spine_link_session` HttpOnly cookie. It does not accept `googleIdToken`, `sub`, email, profile IDs or owner fields from the request body. The request Origin must exactly match the configured HTTPS `SPINE_LINK_PUBLIC_ORIGIN` (default `https://spine-link.vercel.app`).

A successful response is marked `Cache-Control: no-store` and contains a signed bearer assertion, `expiresAt` and `expiresIn=180`. Claims are server-generated and fixed to:

- issuer: `https://spine-link.vercel.app`
- audience: `spine-archive`
- stable subject: verified Google `sub`
- metadata: verified email
- issued-at / expiry: 180 seconds
- unique assertion ID: random 128-bit value

Anonymous archive sessions are not accepted by this bridge.

## Required environment

Configure a separate random secret of at least 32 characters as `ACCOUNT_IDENTITY_BRIDGE_SECRET` in the Spine Link Vercel environment and identically in each intended `spine-archive` Cloudflare Worker. Keep it server-side only; never use a `VITE_` prefix or commit a real value.

`SPINE_LINK_SESSION_SECRET` must remain configured for the existing HttpOnly session cookie. The route supports the existing legacy fallback to `GITHUB_TOKEN` when that session secret is absent, but an explicit independent session secret is preferred.

Set `SPINE_LINK_PUBLIC_ORIGIN` to the canonical HTTPS host that serves the user session cookie. It defaults to `https://spine-link.vercel.app`. The assertion issuer remains fixed to that canonical issuer and must match the archive verifier configuration.

When the bridge secret is missing or too short, the endpoint returns `503 IDENTITY_BRIDGE_UNAVAILABLE`. Invalid/missing account sessions return `401`; a mismatched Origin returns `403`. No assertion is minted in any of these cases.

## Security boundary and remaining work

The signer is a short-lived identity assertion primitive, not asset authorization. The Cloudflare archive must integrate the existing `server/account-identity.mjs` verifier on a server-side route before the assertion is useful. That route must resolve project membership and canonical asset records from a trusted registry; it must not accept client-selected owner/project/asset metadata as authority.

A D1 schema/service foundation and an isolated staging D1 database have been validated in the companion private repository, but they are not bound to either production archive Worker and this signer does not invoke them. There is still no production per-asset authorizer or private immutable object-store binding. Catbox upload must remain disabled until the registry is wired into the request path and project ownership, per-asset classification/grant, revocation, expiry, hash binding and revalidation are implemented and tested. Configuring the shared assertion secret alone does not enable uploads.
