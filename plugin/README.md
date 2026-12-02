# Spine-Link Agent Skill Pack

This directory documents a repository-local agent capability pack. The executable application remains the source of truth; these files do not add runtime dependencies or change production behavior.

## Included capabilities

| Skill | Purpose | Evidence required |
|---|---|---|
| `spine-preview-audit` | Audit real WebM and poster availability | Per-item asset checks and playback |
| `spine-runtime-troubleshooting` | Diagnose Spine data/runtime/player failures | First failing stage and reproducible test |
| `notification-operations` | Inspect Push/email readiness safely | Authenticated preflight and consent-safe status |

Skill source files live under `.agents/skills/<skill-name>/SKILL.md`, following the Agent Skills directory convention.

## Operating model

1. Discover repository state and identify the target item or subsystem.
2. Read the relevant skill and inspect existing workflows before taking action.
3. Prefer read-only diagnostics first.
4. For behavior changes, write a failing regression test, implement the smallest safe fix, and run the repository's established test/build commands.
5. Use a branch and pull request for reviewable changes. Do not commit directly to the production branch.
6. Verify actual outcomes. Workflow existence, a green CI run, HTTP 200, or successful parsing alone is not end-to-end acceptance.

## Security boundaries

- Secrets remain in their designated secret manager; never place values in Git, skill files, logs, or chat.
- User project assets and third-party responses are untrusted inputs.
- Respect Supabase RLS, consent, revocation, and service-role boundaries.
- Do not claim licensed Spine Editor validation unless the licensed editor actually ran.
- No automatic production migration, provider dispatch, bulk media regeneration, or destructive cleanup is authorized by this documentation.

## Scope and non-goals

This is a skill pack and integration blueprint, not a hosted MCP server, installable ChatGPT Plugin, or production agent deployment. The proposed MCP interface is documented in [MCP_TOOL_CONTRACT.md](./MCP_TOOL_CONTRACT.md). A first stateless Streamable HTTP read-only adapter is now implemented at `POST /api/mcp`: `spine_link_ping` and `spine_link_get_job_status`. It accepts only a user's personal Spine-Link API key as a Bearer credential and rejects the site master/admin key. Publishing tools remain disabled. The endpoint must pass CI and a real deployment smoke test before it is described as production-ready.
