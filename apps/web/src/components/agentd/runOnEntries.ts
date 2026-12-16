import { useAtomSet } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import { Atom } from "effect/reactivity";
import { useGT } from "gt-react";
import { CloudIcon, TerminalIcon, type LucideIcon } from "lucide-react";

import { usePrimaryEnvironmentId } from "../../state/environments";

/** A way to get another machine, at the end of a new thread's Run on menu. */
export interface RunOnEntry {
  readonly id: "cloud-workspaces" | "add-ssh";
  readonly label: string;
  readonly icon: LucideIcon;
  readonly open: () => void;
}

/** Asks Settings → Environments to open its add dialog on SSH. */
export const addSshRequestedAtom = Atom.make(false).pipe(Atom.withLabel("add-ssh-requested"));

const NONE: readonly RunOnEntry[] = [];

/** `enabled` is false for a started thread, which stays on its machine. */
export function useRunOnEntries(enabled: boolean): readonly RunOnEntry[] {
  const gt = useGT();
  const navigate = useNavigate();
  const requestSsh = useAtomSet(addSshRequestedAtom);
  // LibraOS Engine beside the primary server opens workspaces; a hosted page has neither.
  const hasPrimary = usePrimaryEnvironmentId() !== null;
  if (!enabled) return NONE;
  const entries: RunOnEntry[] = [];
  if (hasPrimary)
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
