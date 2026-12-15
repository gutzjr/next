# budget-scope — A LibraOS key without the `budget` scope

Console answers the usage reads (GET /v1/credits, /v1/plans, /v1/plan/resets, /v1/plan/members) with 403 `missing_scope` (`scope: "budget"`) for a key that lacks the scope (libraos/cloud#855). Before, Next showed Console's raw refusal or nothing, Settings → Team took the 403 for a team member's key, the key was rechecked as if revoked, and a chat turn still handed code changes to Cloud Workers because the signed-in "Run tasks on" setting read as unknown.

Now those reads fail with `LibraosGatewayError.reason: "missing_scope"` and one message; the handoff rule keeps tasks on this machine for that reason only (not signed in, or any other read failure, is unchanged); Account, Usage and Team each show the same one line saying the key can't read usage and how to fix it. Mobile reads none of these endpoints.

Ours (no upstream counterpart):

- `packages/contracts/src/libraosGateway.ts` — `missing_scope` as a `LibraosGatewayError` reason.
- `apps/server/src/gateway/gatewayCredits.ts` (+ test) — The four usage readers name a missing `budget` scope; Team no longer reads it as not the owner.
- `apps/server/src/gateway/LibraosGateway.ts` (+ test) — Fails those reads with the reason, and does not recheck such a key as refused.
- `apps/server/src/agentd/cloudHandoffRule.ts` (+ test) — `missing_scope` keeps tasks here.
- `apps/web/src/lib/libraosGatewayState.ts`, `libraosGatewayState.logic.ts` (+ test) — `missingScope` on the credits and team usage reads.
- `apps/web/src/components/agentd/useMissingUsageScopeLine.ts` — The one line.
- `apps/web/src/components/agentd/LibraosAccountCard.tsx`, `LibraosCredits.tsx`, `LibraosPlans.tsx`, `TeamSettings.tsx`, `WelcomeLibraosRow.tsx` (+ browser tests) — Show it in place of a failed balance, plan or team read.

Upstream files changed:

- `apps/web/src/i18n/translations/*.json` — The new line, translated in every locale.
- `docs/user/workers.md` — What a key without the budget scope means for where tasks run.
