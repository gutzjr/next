import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { ConnectionOnboarding } from "@t3tools/client-runtime/connection";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  type AgentdWorkspaceError,
  type AgentdWorkspaceMachineInput,
  EnvironmentId,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { readRelayRouteFromUrl, relayBaseUrl, relayHostLabel } from "@t3tools/relay-session/route";
import { T, useGT, Var } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { environmentCatalog } from "~/connection/catalog";
import { useEnvironment } from "~/state/environments";
import { connectPairing } from "~/connection/onboarding";
import { m } from "~/i18n/messages";
import { agentdEnvironment } from "../../lib/agentdState";
import { openLibraosSignInPage } from "../../lib/libraosGatewayState";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";

/** The saved relay route a workspace's confirmed removal takes away; never an SSH or other one. */
export function workspaceRoute(environmentId: string | null, relayHostId: string | undefined) {
  if (environmentId === null || !relayHostId || relayHostLabel(relayHostId) === null) return null;
  const id = EnvironmentId.make(environmentId);
  return {
    environmentId: id,
    routeId: ConnectionOnboarding.bearerConnectionId(id, relayBaseUrl({ hostId: relayHostId })),
  };
}

/**
 * Connect: the server inside the workspace becomes a relay host of the account, with a sign-in of
 * its own approved in the browser, and is added here through the relay. Disconnect revokes the host
 * and removes the environment. Only the desktop app beside Engine runs the commands inside.
 */
export function AgentdWorkspaceMachine({
  environmentId,
  name,
  onError,
  disconnectOnly = false,
  removing = false,
}: {
  readonly environmentId: EnvironmentId;
  readonly name: string;
  readonly onError: (error: AgentdWorkspaceError | null) => void;
  /** A saved workspace: nothing can connect it, but a connected one can still be revoked. */
  readonly disconnectOnly?: boolean;
  readonly removing?: boolean;
}) {
  const gt = useGT();
  const allowed = useAtomValue(agentdEnvironment.workspaceMachine.permissionAtom(environmentId));
  const run = useAtomCommand(agentdEnvironment.workspaceMachine, { reportFailure: false });
  const pair = useAtomCommand(connectPairing, { reportFailure: false });
  const removeRoute = useAtomCommand(environmentCatalog.removeRoute, { reportFailure: false });
  // The workspace's environment while this computer holds its registration.
  const [registered, setRegistered] = useState<EnvironmentId | null>(null);
  const connected = registered !== null;
  // Only My computers could end the old host; a fresh approval sees it gone and connects again.
  const [stuck, setStuck] = useState(false);
  // Its server doesn't answer (woken elsewhere, or stopped), or this app lost its saved route:
  // Reconnect starts it again. Idle or this device offline says nothing about the server.
  const phase = useEnvironment(registered)?.connection.phase;
  const unreachable =
    connected && !stuck && (phase === undefined || phase === "reconnecting" || phase === "error");
  // LibraOS hasn't confirmed the removal yet; the server keeps retrying, even after a restart.
  const [disconnecting, setDisconnecting] = useState(false);
  const [busy, setBusy] = useState<"connect" | "disconnect" | null>(null);
  const [userCode, setUserCode] = useState<string | null>(null);

  const unanswered: AgentdWorkspaceError = {
    code: "failed",
    message: gt`LibraOS Engine didn’t finish the command.`,
  };
  const stuckMessage = gt`LibraOS didn’t confirm that workspace ${{ name }} was removed, and this computer can no longer ask. Remove it on My computers in LibraOS.`;

  async function send(action: AgentdWorkspaceMachineInput["action"]) {
    const result = await run({ environmentId, input: { name, action } });
    return result._tag === "Success" ? result.value : null;
  }

  // The saved environment a Disconnect still waiting for LibraOS removes once it confirms.
  const pendingRemoval = useRef<ReturnType<typeof workspaceRoute>>(null);
  // The relay route this server last named for the workspace, replaced by a new host's.
  const savedRoute = useRef<ReturnType<typeof workspaceRoute>>(null);
  /** Reads whether this server holds the registration; it opens no connection to the workspace. */
  async function readStatus() {
    const result = await run({ environmentId, input: { name, action: "status" } });
    if (result._tag !== "Success" || result.value.kind !== "status") return;
    const status = result.value;
    setRegistered(status.environmentId === null ? null : EnvironmentId.make(status.environmentId));
    setStuck(status.disconnecting === "stuck");
    savedRoute.current = workspaceRoute(status.environmentId, status.relayHostId);
    if (status.disconnecting === "retrying") {
      pendingRemoval.current = workspaceRoute(status.environmentId, status.relayHostId);
      return setDisconnecting(true);
    }
    // Confirmed (or only My computers can now): the saved environment goes only then.
    const pending = pendingRemoval.current;
    pendingRemoval.current = null;
    setDisconnecting(false);
    if (status.disconnecting === "stuck")
      return onError({ code: "revoke_stuck", message: stuckMessage });
    if (pending !== null) await removeRoute(pending);
  }
  const read = useRef<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the server's registration on mount and after an attempted Remove.
  useEffect(() => {
    const key = `${environmentId}:${name}`;
    if (removing) {
      read.current = null;
      return;
    }
    if (!allowed || read.current === key) return;
    read.current = key;
    void readStatus();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the server's retries again while it hasn't confirmed a Disconnect; one read per 10 seconds, no animation.
  useEffect(() => {
    if (!disconnecting || removing) return;
    const timer = window.setInterval(() => void readStatus(), 10_000);
    return () => window.clearInterval(timer);
  }, [disconnecting, readStatus, removing]);

  if (!allowed || (disconnectOnly && !connected)) return null;

  async function connect() {
    onError(null);
    setBusy("connect");
    let answer = await send("connect");
    if (answer?.kind === "signIn") {
      setUserCode(answer.userCode);
      openLibraosSignInPage(answer.verificationUriComplete);
      answer = await send("await");
      setUserCode(null);
    }
    if (answer?.kind !== "connected") {
      setBusy(null);
      if (answer?.kind === "error" && answer.error.code === "revoke_stuck") setStuck(true);
      return onError(answer?.kind === "error" ? answer.error : unanswered);
    }
    setStuck(false);
    setRegistered(EnvironmentId.make(answer.environmentId));
    // A new host for the same environment (the old one is confirmed gone): its old route goes
    // first, or pairing would refuse the new address.
    const previous = savedRoute.current;
    const next = workspaceRoute(
      answer.environmentId,
      readRelayRouteFromUrl(answer.pairingUrl)?.hostId,
    );
    savedRoute.current = next;
    if (previous !== null && next !== null && previous.routeId !== next.routeId)
      await removeRoute(previous);
    // Only the environment the workspace's server named is added, never another the link leads to.
    const added = await pair({
      pairingUrl: answer.pairingUrl,
      expectedEnvironmentId: EnvironmentId.make(answer.environmentId),
      knownAddressOnly: true,
    });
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
      description: gt`Your phone and other computers signed in to LibraOS can open it too, even with this computer closed.`,
    });
  }

  async function disconnect() {
    onError(null);
    setBusy("disconnect");
    const answer = await send("disconnect");
    if (answer?.kind === "disconnected") {
      const route = workspaceRoute(answer.environmentId, answer.relayHostId);
      if (route !== null) await removeRoute(route);
    }
    setBusy(null);
    if (answer?.kind === "disconnecting") {
      pendingRemoval.current = workspaceRoute(answer.environmentId, answer.relayHostId);
      return setDisconnecting(true);
    }
    if (answer?.kind === "disconnected") return setRegistered(null);
    if (answer?.kind === "error" && answer.error.code === "revoke_stuck") setStuck(true);
    onError(answer?.kind === "error" ? answer.error : unanswered);
  }

  return (
    <>
      {!disconnecting ? null : (
        <span className="text-muted-foreground text-xs">
          <T>
            LibraOS hasn’t confirmed the removal yet. This computer keeps asking, even after a
            restart.
          </T>
        </span>
      )}
      {userCode !== null ? (
        <span className="text-muted-foreground text-xs">
          <T>
            Approve the workspace’s sign-in in your browser. Check that it shows{" "}
            <span className="font-mono">
              <Var>{userCode}</Var>
            </span>
            .
          </T>
        </span>
      ) : null}
      {unreachable && !disconnectOnly && !disconnecting ? (
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={busy !== null || removing}
          onClick={() => void connect()}
        >
          {busy === "connect" ? <T>Reconnecting…</T> : <T>Reconnect</T>}
        </Button>
      ) : null}
      {stuck && disconnectOnly ? null : (
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={busy !== null || disconnecting || removing}
          onClick={() => void (connected && !stuck ? disconnect() : connect())}
        >
          {busy === "connect" && (stuck || !connected) ? (
            <T>Connecting…</T>
          ) : busy === "disconnect" || disconnecting ? (
            <T>Disconnecting…</T>
          ) : stuck ? (
            <T>Connect again</T>
          ) : connected ? (
            <T>Disconnect</T>
          ) : (
            <T>Connect as machine</T>
          )}
        </Button>
      )}
    </>
  );
}
