import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type {
  AgentdWorkspaceError,
  AgentdWorkspaceMachineInput,
  EnvironmentId,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { T, useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { connectPairing } from "~/connection/onboarding";
import { m } from "~/i18n/messages";
import { agentdEnvironment } from "../../lib/agentdState";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";

/**
 * Connect: Engine starts the LibraOS Next server inside the running workspace and forwards it to
 * this computer, and the workspace is added as an environment. Disconnect ends both. Offered only
 * in the desktop app on the computer running Engine, where the forward listens.
 */
export function AgentdWorkspaceMachine({
  environmentId,
  name,
  onError,
}: {
  readonly environmentId: EnvironmentId;
  readonly name: string;
  readonly onError: (error: AgentdWorkspaceError | null) => void;
}) {
  const gt = useGT();
  const allowed = useAtomValue(agentdEnvironment.workspaceMachine.permissionAtom(environmentId));
  const run = useAtomCommand(agentdEnvironment.workspaceMachine, { reportFailure: false });
  const pair = useAtomCommand(connectPairing, { reportFailure: false });
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState<"connect" | "disconnect" | null>(null);

  const unanswered: AgentdWorkspaceError = {
    code: "failed",
    message: gt`LibraOS Engine didn’t finish the command.`,
  };

  async function send(action: AgentdWorkspaceMachineInput["action"]) {
    const result = await run({ environmentId, input: { name, action } });
    return result._tag === "Success" ? result.value : null;
  }

  // Only reads whether this server holds the forward; it opens no connection to the workspace.
  const read = useRef<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- shows a connection the server already holds when the card mounts.
  useEffect(() => {
    const key = `${environmentId}:${name}`;
    if (!allowed || read.current === key) return;
    read.current = key;
    void run({ environmentId, input: { name, action: "status" } }).then((result) => {
      if (read.current !== key || result._tag !== "Success") return;
      if (result.value.kind === "status") setConnected(result.value.httpBaseUrl !== null);
    });
  }, [run, allowed, environmentId, name]);

  if (!allowed) return null;

  async function connect() {
    onError(null);
    setBusy("connect");
    const answer = await send("connect");
    if (answer?.kind !== "connected") {
      setBusy(null);
      return onError(answer?.kind === "error" ? answer.error : unanswered);
    }
    setConnected(true);
    const added = await pair({ host: answer.httpBaseUrl, pairingCode: answer.pairingToken });
    setBusy(null);
    if (added._tag === "Failure") {
      if (isAtomCommandInterrupted(added)) return;
      const error = squashAtomCommandFailure(added);
      const reason =
        error instanceof Error ? (thrownErrorMessage(error, m) ?? error.message) : String(error);
      return onError({
        code: "failed",
        message: gt`The server in workspace ${{ name }} started, but this app couldn’t add it (${{ reason }}). Connect again.`,
      });
    }
    toastManager.add({
      type: "success",
      title: gt`Workspace ${{ name }} connected`,
      description: gt`It is now an environment you can pick for projects and threads.`,
    });
  }

  async function disconnect() {
    onError(null);
    setBusy("disconnect");
    const answer = await send("disconnect");
    setBusy(null);
    if (answer?.kind === "disconnected") return setConnected(false);
    onError(answer?.kind === "error" ? answer.error : unanswered);
  }

  return (
    <Button
      type="button"
      size="xs"
      variant="outline"
      disabled={busy !== null}
      onClick={() => void (connected ? disconnect() : connect())}
    >
      {busy === "connect" ? (
        <T>Connecting…</T>
      ) : busy === "disconnect" ? (
        <T>Disconnecting…</T>
      ) : connected ? (
        <T>Disconnect</T>
      ) : (
        <T>Connect as machine</T>
      )}
    </Button>
  );
}
