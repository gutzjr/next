# 488 — The model picker and Settings → Providers group by who bills

The picker mixed the user's own sign-ins, LibraOS Gateway and custom gateways in one list, and showed models it could not run (an agent not installed, an instance not ready, a model marked unavailable) as greyed rows. Now a model it cannot run is left out, and when more than one billing group exists the list titles each group: "Your accounts", then "LibraOS Gateway", then each custom gateway by name. A model offered by several groups gets one row per group. Settings → Providers sorts its list the same way, enabled before disabled within a group, opens on the first enabled one, and names a gateway's agents by agent alone under the gateway's title.

## Upstream files changed

- `apps/web/src/components/chat/ModelPickerContent.tsx` — Leave out unavailable, not-ready and missing-agent models and sub-provider sections. Order instances by billing group, key rows by group and render a title row per group.
- `apps/web/src/components/chat/ModelListRow.tsx` — Drop the "Unavailable" badge and the disabled source choice, which nothing shows any more.
- `apps/web/src/components/chat/ProviderModelPicker.browser.test.tsx` — One row per billing group under its title, and a missing agent's source is not listed.
- `apps/web/src/components/settings/ProviderSettingsPanel.tsx` — Sort by billing group then enabled, title each group, select the first enabled row.
- `apps/web/src/components/settings/ProviderInstanceCard.tsx` — In the list, a gateway's agent shows by agent name.
- `apps/web/src/i18n/translations/*.json` (all locales) — "Your accounts"; the "Needs <agent>", "<source> · needs <agent>" and "Unavailable" strings are gone.
