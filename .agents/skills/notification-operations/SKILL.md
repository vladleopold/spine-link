---
name: notification-operations
description: Safely inspect Spine-Link Push and email notification readiness, consent gates, and delivery worker health.
---

# Notification Operations

## Objective
Diagnose notification readiness without weakening consent, exposing secrets, or sending unsolicited messages.

## Readiness checks
1. Call the authenticated preflight endpoint through the approved server-side path.
2. Report only safe booleans and operational status: authentication, encryption-key configuration, Push readiness, email provider readiness, worker implementation, and schedule state.
3. Distinguish worker invocation success from delivery success. HTTP 200 from a cron invocation does not prove a message was delivered.
4. For email, verify provider API key and sender identity are configured in the Edge Function environment. Never print or retrieve secret values for diagnostics.
5. For Push, verify key configuration, subscription eligibility, current consent, and receipt state.
6. Check delivery counts and worker logs without exposing addresses, endpoints, ciphertext, tokens, or message contents.
7. Confirm that consent is revalidated immediately before provider dispatch. If consent is revoked or eligibility fails, no provider request should be made.
8. Treat provider timeouts as an unknown outcome. Retries must reuse the same stable delivery-scoped idempotency key and identical payload where supported.

## Operational constraints
- Never send a test message to a real user unless that recipient has explicitly opted in and the test is authorized.
- Never replace a transactional email provider with a personal mailbox service.
- Never invent provider credentials or sender identities.
- Never weaken RLS, consent checks, revocation cleanup, or service-role boundaries to make a check pass.
- Do not apply production migrations or deploy functions as part of a read-only diagnosis.

## Acceptance
A channel is ready only when its provider configuration, worker implementation, schedule, consent controls, and required keys are all verified. Report each dimension separately.
