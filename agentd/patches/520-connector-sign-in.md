# #520 — Connectors: add by URL, detect sign-in, and Connect

- `packages/contracts/src/rpc.ts` — add `agentd.customizeConnectorProbe`, `…ConnectStart`, `…ConnectComplete` and `…Disconnect` next to the other Customize connector methods.
- `packages/contracts/src/clientRpcPermissions.ts` — the four new methods take maintain access, like adding a connector.
- `packages/contracts/src/agentdCustomize.ts` — `reach` explains how a new session reaches an enabled app connector with a known address.
- `apps/server/src/ws.ts` — route the four methods to `AgentdConnectorsService`.
- `apps/server/src/observability/RpcInstrumentation.ts` — count them under `agentd`.
- `apps/server/src/mcp/McpClientOAuth.ts` — register as "LibraOS Next · <this computer's name>" so people can tell their computers apart on the service's consent page, and end local relays before contacting the issuer to revoke a grant.
- `apps/server/src/server.ts` — give the MCP sign-in the server environment, for that name.
- `apps/web/src/i18n/translations/*.json` — the new Connectors strings in every locale, and "Needs sign-in", which they reuse.
- `apps/server/src/mcp/McpGateway.ts` — with Labs off, `route` still points a server LibraOS Next holds a grant for at the gateway; every other server comes back exactly as configured and is not recorded, so the relay refuses it.
- `apps/server/src/mcp/mcpGatewayPolicy.ts` — `gatewayStillAllows` no longer asks Labs: only granted servers are routed with it off, and the relay still needs the grant and the server's current config.
- `apps/server/src/mcpApps/McpSignIn.ts` — list eligible sign-ins in Settings regardless of Labs. A thread's card signs in through T3 with Labs off only for a server the thread already routes.
- `packages/contracts/src/provider.ts` — document `labs-off` as a legacy Settings availability reason.
- `packages/provider-acp/src/server/adapter.ts` — the skipped-servers notice no longer says the signed-in ones need Labs.
- Tests: `McpGateway.test.ts`, `McpSignIn.test.ts`, `AcpAdapterV2.test.ts` follow the above.

No second OAuth client: `AgentdConnectorsService` calls upstream's `McpClientOAuth` (RFC 9728/8414 discovery, dynamic client registration, PKCE, loopback redirect pasted back through `useMcpSignInDialog`). A connector added for "Every agent" is one of LibraOS Next's own servers (Settings → Tools), so its grant stays in the server's secret store. Connect goes straight to the service's sign-in, with no Labs switch: once connected, each new agent session reaches the server through LibraOS Next's local gateway (`/mcp/up/<name>`), with only the session's own bearer in its config. Servers nobody connected here are configured for agents exactly as before Labs existed, and need no new sign-in. With Labs → MCP gateway on, behaviour is unchanged: LibraOS Next also routes and signs in the rest. Sign out, removing the server or switching it off ends its routing at once (open relays end, the relay finds no grant or no server) and revokes as #527 describes. Each connector row says how a new session reaches it (`reach`: `libraosNext` or `agent`).

Agents, for a connected server with Labs off: Claude Code and Codex get it at the gateway URL (tests build both configs). opencode gets it the same way, as it gets the user's servers (`session.tools`) whenever LibraOS Next starts its server; not on an opencode server set by URL. ACP agents (Kiro, Antigravity, …) get it, through the stdio bridge for those without HTTP MCP. Pi and Muse Code take none of LibraOS Next's servers yet, so neither connected nor unconnected ones reach them. A connector written into one agent's own configuration has no Connect yet: Claude Code still asks for its sign-in in the thread that first uses it (`mcp_authenticate`), Codex's own login (`mcpServer/oauth/login`) is not wired in, and opencode and Pi connectors are not edited here, with the reason shown as before.

Web copy follows in a UI task: Customize → Connectors still says Labs is needed to connect, and Settings → Tools still hides Sign in for a signed-out server with Labs off.
