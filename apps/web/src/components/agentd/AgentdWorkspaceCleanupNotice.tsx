import type { EnvironmentId } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import { T, useGT, Var } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { useRelayEnvironmentDiscovery } from "~/state/environments";
import { agentdEnvironment } from "../../lib/agentdState";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { consoleAccountStateAtom } from "./account/consoleAccount";
import { refreshAccountComputers } from "./account/consoleAccountCommands";
import { libraosConsoleUrl } from "./libraosConsole";
import { ExternalLink } from "./LibraosCredits";

type Leftover = { readonly key: string; readonly name: string; readonly environmentId: string };

/**
 * A removed workspace whose remote access only My computers can end, named until the person says
 * it is done or this device's account list no longer has it. The server keeps it across restarts.
 */
export function AgentdWorkspaceCleanupNotice({
  environmentId,
  workspaces,
}: {
  readonly environmentId: EnvironmentId;
  /** Engine's current workspace names, read again after a Remove. */
  readonly workspaces: ReadonlyArray<string>;
}) {
  const gt = useGT();
  const allowed = useAtomValue(agentdEnvironment.workspaceMachine.permissionAtom(environmentId));
  const run = useAtomCommand(agentdEnvironment.workspaceMachine, { reportFailure: false });
  const refreshAccount = useAtomCommand(refreshAccountComputers, { reportFailure: false });
  const discovery = useRelayEnvironmentDiscovery();
  const account = useAtomValue(consoleAccountStateAtom);
  const [leftovers, setLeftovers] = useState<ReadonlyArray<Leftover & { accountEmail?: string }>>(
    [],
  );

  /** Tells the server which leftovers are gone, and shows the ones it still keeps. */
  async function send(done: ReadonlyArray<string>) {
    const result = await run({
      environmentId,
      input: { action: "cleanup", ...(done.length > 0 ? { done } : {}) },
    });
    if (result._tag === "Success" && result.value.kind === "cleanup")
      setLeftovers(result.value.workspaces);
  }

  // What was last asked of the server: the workspaces listed, then the hosts found gone.
  const asked = useRef<{ names: string | null; gone: string }>({ names: null, gone: "" });
  const names = workspaces.join("\n");

  // The account's list, when this device has it for the same account, says the host is gone.
  const signedInAs = account._tag === "SignedIn" ? account.email.toLowerCase() : null;
  const listed =
    discovery.listed && !discovery.refreshing && Option.isNone(discovery.error) && signedInAs;
  const gone = listed
    ? leftovers
        .filter(
          (each) =>
            // Another account's list says nothing about this host.
            each.accountEmail === signedInAs && !discovery.environments.has(each.environmentId),
        )
        .map((each) => each.key)
    : [];
  const goneKey = gone.join("\n");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the server's kept leftovers on mount and after a Remove changes the list, and tells it once the account's list no longer has one.
  useEffect(() => {
    if (!allowed) return;
    if (asked.current.names !== names) {
      asked.current.names = names;
      void send([]);
    }
    if (goneKey !== "" && asked.current.gone !== goneKey) {
      asked.current.gone = goneKey;
      void send(gone);
    }
  });

  if (!allowed || leftovers.length === 0) return null;
  return (
    <ul className="space-y-1">
      {leftovers.map((leftover) => (
        <li
          key={leftover.key}
          role="alert"
          className="flex flex-wrap items-center gap-x-2 gap-y-1 text-destructive"
        >
          <span className="min-w-0 wrap-anywhere">
            <T>
              Removed workspace <Var>{leftover.name}</Var> may still have remote access. Remove
              “Workspace <Var>{leftover.name}</Var>” on My computers.
            </T>
          </span>
          <ExternalLink
            href={libraosConsoleUrl("/computers")}
          >{gt`Open My computers`}</ExternalLink>
          {signedInAs === null ? null : (
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => void refreshAccount(undefined)}
            >
              <T>Check again</T>
            </Button>
          )}
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => void send([leftover.key])}
          >
            <T>It’s removed</T>
          </Button>
        </li>
      ))}
    </ul>
  );
}
