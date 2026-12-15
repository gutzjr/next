# A running cloud workspace as a machine

- `packages/contracts/src/rpc.ts`: declare `agentd.workspaceMachine`.
- `packages/contracts/src/clientRpcPermissions.ts`: it needs the maintain scope, like the workspace's other actions: it installs and starts a server inside and mints its pairing code.
- `packages/ssh/src/tunnel.ts`: export the pairing and stop script builders, so a workspace runs the same scripts an SSH host does.
- `apps/server/src/ws.ts`: route the method to the workspace sessions service.
- `apps/server/src/observability/RpcInstrumentation.ts`: count the method under `agentd`.
- `apps/server/vite.config.ts`: the server build carries the release source and the archive hashes, as the desktop build does since #500.
- `apps/web/src/i18n/translations/*.json`: the button's copy.

The action is on a running workspace's row on the Machines page (and wherever else the workspace card's actions show). A workspace's sshd forces `workspace _launch` and allows no forwarding, so the SSH host path cannot reach it. Connect as machine instead runs, through LibraOS Engine on this computer, the SSH host's own launch script with `workspace exec NAME -- sh …` (the script on stdin): it installs this app version's server archive inside, checked against the build's pin, and starts or reuses the server on the workspace's loopback. A second exec mints a pairing code, and `workspace forward NAME PORT --json` is held open to reach it. The client then adds `http://127.0.0.1:LOCAL` with that code as an environment. Disconnect ends the forward and stops the server it started; the saved environment stays, offline, until Connect again.

The server uses the workspace's own `libraos-engine` as `AGENTD_BIN` when it has one, not the copy in the archive, so tasks started there reach the workspace's own ledger. The forward listens on the loopback of the computer running Engine, so, as with the dash's sign-in link, the server connects (and hands out a pairing code) only for that computer's desktop app; status and disconnect answer any client. A workspace that cannot download the archive is told to; the app does not send it over `workspace exec`.
