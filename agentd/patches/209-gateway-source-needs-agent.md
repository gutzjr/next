# 209 — A gateway source whose agent is missing says so

A gateway whose agent is not installed here (Claude Code for an Anthropic-format gateway) used to vanish from the model picker, so its models looked like they came only from the other source. The picker leaves its models out (see [488-picker-billing-groups](488-picker-billing-groups.md)) and offers an Install action that opens the welcome page's agent install for that computer. It is not run through Pi, and the picker never moves to another source on its own.

A source counts as missing its agent when it is a gateway instance that is turned on and whose last check found no CLI (`installed: false` with status `error`). An agent that has not been checked yet reads `installed: false` with a warning and stays hidden as before. The notice names the source.

## Upstream files changed

- `apps/web/src/components/chat/ModelPickerContent.tsx` — Show a notice with an Install action for a gateway source whose agent is missing.
- `apps/web/src/components/chat/ProviderModelPicker.browser.test.tsx` — A gateway source with no Claude Code is not listed, and Install opens the welcome page.
- `apps/web/src/i18n/translations/*.json` (all ten locales) — The notice and "(not installed)" strings.
- `docs/user/welcome-page.md` — A gateway's source needs its agent installed; the picker leaves it out and offers Install.

Ours: `apps/web/src/components/onboarding/CustomGatewayList.tsx` — "Used by" marks an agent that is not installed.
