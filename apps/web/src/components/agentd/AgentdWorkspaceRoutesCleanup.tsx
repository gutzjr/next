import type { AgentdWorkspaceRelayRoute, EnvironmentId } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useEffect, useEffectEvent } from "react";

import { environmentCatalog } from "~/connection/catalog";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { agentdEnvironment } from "../../lib/agentdState";
import { useAtomCommand } from "../../state/use-atom-command";
import { workspaceRoute } from "./AgentdWorkspaceMachine";

const READ_EVERY_MS = 60_000;

const isTagged = (error: unknown, tag: string) =>
  typeof error === "object" && error !== null && "_tag" in error && error._tag === tag;

/**
 * Removes the saved relay route of each workspace whose removal LibraOS confirmed, also when this
 * app was closed at that moment or the workspace's row is gone. The server keeps them until told.
 */
export function AgentdWorkspaceRoutesCleanup() {
  const environmentId = usePrimaryEnvironmentId();
  return environmentId === null || !window.desktopBridge ? null : (
    <RoutesCleanup environmentId={environmentId} />
  );
}

function RoutesCleanup({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const allowed = useAtomValue(agentdEnvironment.workspaceMachine.permissionAtom(environmentId));
  const run = useAtomCommand(agentdEnvironment.workspaceMachine, { reportFailure: false });
  const removeRoute = useAtomCommand(environmentCatalog.removeRoute, { reportFailure: false });

  const drain = useEffectEvent(async () => {
    const read = await run({ environmentId, input: { action: "routes" } });
    if (read._tag !== "Success" || read.value.kind !== "routes") return;
    const removed: Array<AgentdWorkspaceRelayRoute> = [];
    for (const route of read.value.routes) {
      const saved = workspaceRoute(route.environmentId, route.relayHostId);
      const result = saved === null ? null : await removeRoute(saved);
      // An environment no longer saved here has no route left to remove.
      if (
        result === null ||
        result._tag === "Success" ||
        isTagged(squashAtomCommandFailure(result), "EnvironmentNotRegisteredError")
      )
        removed.push(route);
    }
    if (removed.length > 0) await run({ environmentId, input: { action: "routes", removed } });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the server's confirmed removals at start and once a minute; no animation.
  useEffect(() => {
    if (!allowed) return;
    void drain();
    const timer = window.setInterval(() => void drain(), READ_EVERY_MS);
    return () => window.clearInterval(timer);
  }, [allowed]);

  return null;
}
