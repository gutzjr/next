import { useAtomSet } from "@effect/atom-react";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  AuthSourceControlWriteScope,
  type EnvironmentId,
  type EnvironmentMachineKind,
  resolveEnvironmentMachineKind,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { Atom } from "effect/reactivity";
import { useGT } from "gt-react";
import { CloudIcon, ServerIcon, TerminalIcon, type LucideIcon } from "lucide-react";

import type { DraftId } from "../../composerDraftStore";
import { useAgentdWorkspaceDefaults, useAgentdWorkspaces } from "../../lib/agentdState";
import { useLibraosGateway } from "../../lib/libraosGatewayState";
import { useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
import { useEnvironmentsDenyingScope } from "../../state/session";
import { chooseCloud, setRunOnTarget, useRunOnStore } from "./cloudRun";

/**
 * An entry of a new thread's Run on menu. With `target`, it is something the draft runs on (Cloud,
 * or a machine the project is added to on send) and reads as chosen; else it opens a way to get
 * another machine, at the end of the menu.
 */
export interface RunOnEntry {
  readonly id: string;
  readonly label: string;
  readonly icon: LucideIcon;
  /** Drawn with the machine's own icon, like the machines above it. */
  readonly machine?: EnvironmentMachineKind;
  readonly open: () => void;
  /** `blocked`: why it can't be chosen now, shown beside it. */
  readonly target?: {
    readonly selected: boolean;
    readonly first: boolean;
    readonly blocked?: string;
  };
}

/** Asks Settings → Environments to open its add dialog on SSH. */
export const addSshRequestedAtom = Atom.make(false).pipe(Atom.withLabel("add-ssh-requested"));

const NONE: readonly RunOnEntry[] = [];
const NO_MACHINES: readonly { readonly environmentId: EnvironmentId }[] = [];

/**
 * `draftId` is null for a started thread, which stays on its machine. Every other machine is
 * listed, a connected workspace too: choosing one adds the project there on send, and one that
 * can't take it says why. `projectMachines` already have the project and are listed above.
 */
export function useRunOnEntries(
  draftId: DraftId | null,
  project: EnvironmentProject | null = null,
  projectMachines: readonly { readonly environmentId: EnvironmentId }[] = NO_MACHINES,
): readonly RunOnEntry[] {
  const gt = useGT();
  const navigate = useNavigate();
  const requestSsh = useAtomSet(addSshRequestedAtom);
  // LibraOS Engine beside the primary server opens workspaces; a hosted page has neither.
  const primary = usePrimaryEnvironmentId();
  // Connecting a workspace runs commands and a browser sign-in beside Engine: the desktop app only.
  const engine = draftId !== null && window.desktopBridge ? primary : null;
  const account = useLibraosGateway(engine, engine !== null).data?.account?.email ?? null;
  const asked = engine !== null && account !== null ? engine : null;
  const workspaces = useAgentdWorkspaces(asked).data;
  const defaults = useAgentdWorkspaceDefaults(asked).data;
  const chosen = useRunOnStore((state) => (draftId === null ? undefined : state.targets[draftId]));
  const { environments } = useEnvironments();
  // A session not read yet (a relay still connecting) is no refusal; only the host's answer is.
  const cannotClone = useEnvironmentsDenyingScope(environments, AuthSourceControlWriteScope);
  if (draftId === null) return NONE;
  const hasProject = new Set([
    project?.environmentId,
    ...projectMachines.map((machine) => machine.environmentId),
  ]);
  const hasRemote = Boolean(project?.repositoryIdentity?.locator.remoteUrl);
  const entries: RunOnEntry[] = [];
  const canOpen =
    workspaces?.state === "listed" &&
    (workspaces.workspaces.some((workspace) => workspace.localKey) ||
      (defaults?.state === "read" && defaults.canOpen));
  // A chosen target stays listed and shown while its row would otherwise go (a failed workspace
  // list, the project now there): Send goes to it, so the menu must say so.
  const cloudAccount = account ?? (chosen?.kind === "cloud" ? chosen.account : null);
  if ((canOpen || chosen?.kind === "cloud") && cloudAccount !== null)
    entries.push({
      id: "cloud",
      label: gt`Cloud`,
      icon: CloudIcon,
      open: () => chooseCloud(draftId, cloudAccount),
      target: { selected: chosen?.kind === "cloud", first: true },
    });
  for (const machine of environments) {
    const chosenHere = chosen?.kind === "machine" && chosen.environmentId === machine.environmentId;
    if (hasProject.has(machine.environmentId) && !chosenHere) continue;
    const blocked = !hasRemote
      ? gt`This project has no Git remote to clone there`
      : machine.connection.phase !== "connected"
        ? gt`Not connected`
        : machine.serverConfig === null
          ? gt`Still loading`
          : cannotClone.has(machine.environmentId)
            ? gt`This app can’t add projects there`
            : undefined;
    entries.push({
      id: `machine:${machine.environmentId}`,
      label: machine.label,
      icon: ServerIcon,
      machine: resolveEnvironmentMachineKind(machine.serverConfig),
      open: () =>
        setRunOnTarget(draftId, { kind: "machine", environmentId: machine.environmentId }),
      target: {
        selected: chosenHere,
        first: false,
        ...(blocked === undefined ? {} : { blocked }),
      },
    });
  }
  if (primary !== null)
    entries.push({
      id: "cloud-workspaces",
      label: gt`Cloud workspaces…`,
      icon: CloudIcon,
      open: () => void navigate({ to: "/machines", hash: "agentd-workspaces" }),
    });
  // Only the desktop app can open SSH tunnels.
  if (window.desktopBridge)
    entries.push({
      id: "add-ssh",
      label: gt`Add SSH connection…`,
      icon: TerminalIcon,
      open: () => {
        requestSsh(true);
        void navigate({ to: "/settings/connections" });
      },
    });
  return entries;
}
