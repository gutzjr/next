# 537: `--version` and help name LibraOS Next

`lnext --version` (and every other name of the command) printed `t3 v<version>` from the fast path that skips Effect's CLI, while Effect's own `--version` already printed `lnext v<version>`. Both now print `lnext v<version>`. Help named `T3CODE_HOME`, `T3CODE_LAN` and `T3CODE_LOG_WS_EVENTS` as the flags' variables; it now names the `LIBRAOS_NEXT_` spellings, which the server already reads first (1038), and the root help says the `T3CODE_*` names still work.

The SSH runner reuses a remote host's `t3` only when its version line matches exactly, so it accepts both `lnext v<version>` and the older `t3 v<version>`.

## Files

- `agentd/patches/537-cli-version-env-names.md` — this file.
- `apps/server/src/binCli.test.ts` — `--version` prints `lnext v…` on the fast path and through Effect; help names `LIBRAOS_NEXT_HOME` and `LIBRAOS_NEXT_LAN`, no `T3CODE_` variable.
- `apps/server/src/binCli.ts` — root help says variables are `LIBRAOS_NEXT_*` and the `T3CODE_*` names still work.
- `apps/server/src/cli/config.ts` — `--base-dir`, `--lan` and `--log-websocket-events` name their `LIBRAOS_NEXT_` variables.
- `apps/server/src/cliVersion.ts` — the fast `--version` prints `lnext`, as Effect's does.
- `docs/user/diagnostics.md` — `LIBRAOS_NEXT_HOME` beside `--base-dir`.
- `packages/ssh/src/tunnel.test.ts` — a host printing `lnext v…` or `t3 v…` is reused; another name is not.
- `packages/ssh/src/tunnel.ts` — the runner accepts `lnext v<version>` as well as `t3 v<version>`.
