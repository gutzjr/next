# #520 — Connectors: add by URL, detect sign-in, and Connect

- `packages/contracts/src/rpc.ts` — add the `mcpGateway.signIn.watch` stream (#563), and add `agentd.customizeConnectorProbe`, `…ConnectStart`, `…ConnectComplete` and `…Disconnect` next to the other Customize connector methods.
- `packages/contracts/src/clientRpcPermissions.ts` — the four new methods take maintain access, like adding a connector; watching a sign-in by its unguessable attempt id needs only read access, so Connect can watch it too.
- `packages/contracts/src/agentdCustomize.ts` — Connect's start returns `attemptId` and `listening` (#563); `reach` explains how a new session reaches an enabled app connector with a known address.
- `apps/server/src/ws.ts` — route the four methods to `AgentdConnectorsService`, and `mcpGateway.signIn.watch` to `McpSignIn`.
- `apps/server/src/observability/RpcInstrumentation.ts` — count them under `agentd`, and the sign-in watch under `provider`.
- `apps/server/src/mcp/McpClientOAuth.ts` — listen on the attempt's own 127.0.0.1 port while a sign-in waits (#563), finish it through the caller's own completion, publish its outcome for `watch`, and tell a pasted sign-in page or code-less address apart; also register as "LibraOS Next · <this computer's name>" so people can tell their computers apart on the service's consent page, and end local relays before contacting the issuer to revoke a grant.
- `apps/server/src/server.ts` — give the MCP sign-in the server environment, for that name.
- `apps/web/src/i18n/translations/*.json` — translate connector copy and the optional Labs setting in every web locale.
- `apps/web/src/components/chat/McpSignInDialog.tsx` — let Connect open the service's sign-in page from the click and keep the manual link available.
- `apps/web/src/components/settings/LabsSettingsPanel.tsx` — describe routing through LibraOS Next as optional.
- `apps/web/src/components/settings/SettingsSidebarNav.tsx` — make Tools available in settings navigation regardless of Labs.
- `apps/web/src/components/settings/SettingsSidebarNav.composition.browser.test.tsx` — update the navigation fixture for Tools without a Labs gate.
- `apps/web/src/components/settings/ToolsSettingsPanel.tsx` — remove the obsolete Labs banner from server sign-ins.
- `apps/web/src/components/settings/settingsSearch.ts` — index Tools for any environment.
- `apps/web/src/components/settings/settingsSearch.test.ts` — cover the Tools navigation and search entries.
- `apps/web/src/components/settings/toolsSettings.logic.ts` — remove logic for the obsolete Labs banner.
- `apps/web/src/components/settings/useAvailableSettingsSearchItems.ts` — remove the Labs dependency from Tools availability.
- `scripts/scenarios/connector-sign-in-without-labs.e2e.ts` — drive connector sign-in and Settings in the running web app against a local OAuth service.
- `apps/server/src/mcp/McpGateway.ts` — with Labs off, `route` still points a server LibraOS Next holds a grant for at the gateway; every other server comes back exactly as configured and is not recorded, so the relay refuses it.
- `apps/server/src/mcp/mcpGatewayPolicy.ts` — `gatewayStillAllows` no longer asks Labs: only granted servers are routed with it off, and the relay still needs the grant and the server's current config.
- `apps/server/src/mcpApps/McpSignIn.ts` — hand the listener the same completion as a pasted address for Settings and a thread's card, return the attempt id and whether it listens, and serve `watchSignIn` (#563). List eligible sign-ins in Settings regardless of Labs. A thread's card signs in through T3 with Labs off only for a server the thread already routes.
- `packages/contracts/src/provider.ts` — `McpSignInProgress`, the watch input, and `attemptId`/`listening` on both sign-in start results (#563); document `labs-off` as a legacy Settings availability reason.
- `packages/provider-acp/src/server/adapter.ts` — the skipped-servers notice no longer says the signed-in ones need Labs.
- `apps/server/src/mcp/McpClientOAuth.test.ts` — the fake issuer redirects to the listener; refusals, closing and pasting with and without a port (#563).
- `apps/server/src/mcp/McpGateway.test.ts` — verify routing, unconnected servers, and immediate access teardown.
- `apps/server/src/mcpApps/McpSignIn.test.ts` — verify a thread's sign-in finishing through the listener; verify Settings sign-in with Labs off and relay teardown on sign-out.
- `apps/server/src/orchestration-v2/Adapters/AcpAdapterV2.test.ts` — update the skipped-servers notice expectation.
- `docs/user/tools.md` — explain sign-in from both entry points and what the optional Labs switch does.

`AgentdConnectorsService` uses `McpClientOAuth` for discovery, dynamic client registration, PKCE and the loopback redirect pasted into `useMcpSignInDialog`. A connector added for "Every agent" shares its Settings → Tools configuration. Connect opens the service's sign-in, and the grant stays in the server's secret store. New agent sessions get `/mcp/up/<name>` and only the session's own bearer. With Labs off, unsigned servers go to agents as configured. With Labs on, thread notices can also sign in to eligible HTTP servers. Sign out and removal end local access and request issuer revocation as #527 describes. Switching a server off stops its relay access and keeps its sign-in available for when the server is switched on again. Customize uses `reach` to explain agent limitations when LibraOS Next supplies the sign-in.

Agents, for a connected server with Labs off: Claude Code and Codex get it at the gateway URL (tests build both configs). opencode gets it the same way, as it gets the user's servers (`session.tools`) whenever LibraOS Next starts its server; not on an opencode server set by URL. ACP agents (Kiro, Antigravity, …) get it, through the stdio bridge for those without HTTP MCP. Pi and Muse Code take none of LibraOS Next's servers yet, so neither connected nor unconnected ones reach them. A connector written into one agent's own configuration has no Connect yet: Claude Code still asks for its sign-in in the thread that first uses it (`mcp_authenticate`), Codex's own login (`mcpServer/oauth/login`) is not wired in, and opencode and Pi connectors are not edited here, with the reason shown as before.

#563: while a sign-in LibraOS Next runs itself is pending, `McpClientOAuth` listens on 127.0.0.1 at a port the system picks (`agentd/mcpSignInCallback.ts`) for GET /callback with that attempt's state, and runs the same completion a paste runs, so whichever comes first finishes it once. It closes on completion, decline, failure, a newer attempt, sign-out, expiry and shutdown. Clients get `attemptId` and `listening` from start and watch `mcpGateway.signIn.watch`. A sign-in an agent runs itself is unchanged: Claude Code's own callback page and Codex's own listener already finish theirs on this machine (each `complete` checks that first); opencode, ACP agents and Pi have no adapter sign-in, so their servers sign in through LibraOS Next or not at all.
