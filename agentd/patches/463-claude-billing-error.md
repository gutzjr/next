# 463 — A Claude credit refusal names which account ran out

Claude Code reports every credit refusal as `billing_error` with the text "Credit balance is too low", whoever it bills, and the turn ended as "Claude gave up after repeated API errors." People on the LibraOS Gateway took it for their Claude plan and signed in again, which cannot help (#463). The failed turn now names the account from the endpoint the session sent to:

- LibraOS Gateway, its own 402 refusal: "Your LibraOS credits have run out" with the Console's Credits page, which still shows the Buy credits card (#327), plus the way back to the built-in Claude Code agent and its own login. A team member's refusal ("Your team's LibraOS credits") sends them to the team's owner instead, and a member's or plan's own limit keeps the Gateway's words.
- LibraOS Gateway, any other credit refusal: the Gateway's model provider ran out, not the person's LibraOS balance or Claude plan. The Gateway refuses a person's balance only with 402 `insufficient_credits` ("LibraOS credits have run out", libraos/cloud `internal/modelapi`); "Credit balance is too low" is Anthropic's own wording, so through the Gateway it is the Gateway's upstream account (compare #287).
- Another endpoint: its host, and that the key sent there is billed, not the Claude plan.
- Anthropic's API with `ANTHROPIC_API_KEY`: that key's Console account, or remove the key to use the Claude login.
- A Claude login: its plan's billing.

The failure is marked not retryable, and it is never classed as a usage limit, so no usage-limit recovery resumes it. Claude Code's own retries inside the turn are not ours to change.

Ours: `apps/server/src/agentd/claudeBillingFailure.ts` (+ test).

## Upstream files changed

- `apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts` — Keeps a root `billing_error`'s text and gives the result that message, not retryable, ahead of the login hint and the usage limit.
- `apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.test.ts` — A Gateway upstream credit error and the Gateway's own 402 name their account and are not retryable.
- `docs/user/welcome-page.md` — Says which billing message is the LibraOS balance and what to do for the others.
