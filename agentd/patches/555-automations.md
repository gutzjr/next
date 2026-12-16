# Automations on LibraOS Engine schedules (libraos/next#555), read side

- `packages/contracts/src/rpc.ts`: declare `agentd.schedules` (Engine's `schedule list`) and `agentd.scheduleAction` (disable only).
- `packages/contracts/src/index.ts`: export `agentdSchedules.ts`.
- `packages/contracts/src/clientRpcPermissions.ts`: `agentd.scheduleAction` needs the operate scope, as stopping a task does.
- `apps/server/src/auth/RpcAuthorization.ts`: `agentd.schedules` is a read.
- `apps/server/src/observability/RpcInstrumentation.ts`: count both methods under `agentd`.
- `apps/server/src/ws.ts`: route both methods to the agentd bridge.
- `packages/client-runtime/package.json`: export `agentd/automations`.
- `apps/web/src/components/settings/settingsSearch.ts`, `apps/web/src/components/settings/SettingsSidebarNav.tsx`, `apps/web/src/routeTree.gen.ts`: the Settings → Automations page, its search entry and icon.
- `apps/web/src/components/CommandPalette.tsx`: an "Open Automations" action.
- `apps/{web,mobile}/src/i18n/translations/*.json`: the new copy.
- `pnpm-workspace.yaml`: let `@astrojs/mdx` take `markdown-satteri` 0.4. A resolve without the lockfile, as check:changed runs for a changed `package.json`, picks mdx 8.2, which asks for 0.5. The lockfile still holds 8.1.6.

Next keeps no copy of a schedule: Settings and the phone read `schedule list` each time. The only action is Disable, a person's click through the guarded `agentd.scheduleAction`; the contract and the server accept no other action, so no client turns an automation on through Next. A turned-off row shows the terminal command that turns it on (`libraos-engine schedule enable NAME`, with `--repo DIR` for a file schedule), where Engine shows the definition it would run. Enable, Run now, Delete and the chat draft card come in a later change.

Disable names its schedule with `--source engine|file`, and a file schedule's with `--repo`. An Engine before libraos/core#1999 knows neither `list --json` nor `--source`: the server retries a refused `list --json` without the flag, and a file schedule's Disable without `--source` (never an Engine schedule's, which could hit a same-named file one). An Engine without `schedule list` at all gets the newer-Engine notice.

"Where" follows Engine's `clock`: a cloud automation "Starts when this computer is on" until Engine reports `clock: cloud` (libraos/cloud#850), then "Runs while this computer is off". `ScheduledRunsNote` says the same once a cloud automation is listed, both ways in a mixed list.

A last run links to `/agentd#agentd-task-<id>`, which now opens that task on the LibraOS Engine page.
