# #539 — MCP sign-in names LibraOS Next, not T3 Code

The registration name itself changed with #520 (see `520-connector-sign-in.md`). This adds a test that holds it there and fixes the one remaining place a person sees the old name.

Kept: `CODEX_CLIENT_NAME` in `apps/server/src/provider/CodexProvider.ts` stays "T3 Code". It is the originator Codex picks its model catalog by, sent to the Codex app server and never shown to a person; changing it could change which models Codex offers.

Upstream files:

- `apps/server/src/mcp/McpClientOAuth.ts` — The error for a failed registration says "didn't register LibraOS Next as a client".
- `apps/server/src/mcp/McpClientOAuth.test.ts` — The mock records each registration's `client_name`: "LibraOS Next" without a server environment, "LibraOS Next · <computer>" with one.
