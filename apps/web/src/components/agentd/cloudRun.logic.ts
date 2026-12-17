import type { AgentdWorkspace, EnvironmentId, ScopedProjectRef } from "@t3tools/contracts";

/** What a new thread runs on when it isn't a machine that has the project yet. */
export type RunOnTarget =
  | { readonly kind: "cloud"; readonly account: string }
  /** A connected machine without the project: the project is cloned there on send. */
  | { readonly kind: "machine"; readonly environmentId: EnvironmentId };

export interface CloudLimits {
  readonly perDay: number;
  readonly perMonth: number;
}

export const DEFAULT_CLOUD_LIMITS: CloudLimits = { perDay: 2, perMonth: 20 };
const CLOUD_WORKSPACE_NAME = "cloud";

export type CloudRunStep = "workspace" | "open" | "wake" | "connect" | "approve" | "project";

export type CloudWorkspace = Pick<AgentdWorkspace, "name" | "state" | "localKey">;

/**
 * The one last used for Cloud, else the only one, else one named "cloud". Only a workspace this
 * computer holds the key of can be woken and connected from here.
 */
export function pickCloudWorkspace(
  workspaces: readonly CloudWorkspace[],
  lastUsed: string | null,
): CloudWorkspace | null {
  const reachable = workspaces.filter((workspace) => workspace.localKey);
  return (
    reachable.find((workspace) => workspace.name === lastUsed) ??
    (reachable.length === 1 ? reachable[0] : undefined) ??
    reachable.find((workspace) => workspace.name === CLOUD_WORKSPACE_NAME) ??
    null
  );
}

export interface CloudRunDeps {
  readonly listWorkspaces: () => Promise<readonly CloudWorkspace[]>;
  readonly openWorkspace: (name: string) => Promise<CloudWorkspace>;
  readonly wakeWorkspace: (name: string) => Promise<CloudWorkspace>;
  /** Connects it as a machine; `onApprove` names the code a browser approval shows. */
  readonly connectMachine: (
    name: string,
    onApprove: (userCode: string) => void,
  ) => Promise<EnvironmentId>;
  /** The project on that machine, cloned at the chosen branch when it isn't there yet. */
  readonly ensureProject: (environmentId: EnvironmentId) => Promise<ScopedProjectRef>;
  /** Points the draft at the project there and sends it; `workspace` is the Cloud one used. */
  readonly start: (projectRef: ScopedProjectRef, workspace: string | null) => void;
}

/**
 * Does only what is needed for the thread to start on the target: pick, open or wake the
 * workspace, connect it, make sure the project is there, then start. A step that fails throws,
 * after `onStep` named it, and the draft is touched only by `start`, so it stays as typed.
 */
export async function ensureRunOnTarget(
  target: RunOnTarget,
  lastUsed: string | null,
  deps: CloudRunDeps,
  onStep: (step: CloudRunStep, userCode?: string) => void,
): Promise<void> {
  let workspace: string | null = null;
  let environmentId: EnvironmentId;
  if (target.kind === "machine") environmentId = target.environmentId;
  else {
    onStep("workspace");
    let picked = pickCloudWorkspace(await deps.listWorkspaces(), lastUsed);
    if (picked === null) {
      onStep("open");
      picked = await deps.openWorkspace(CLOUD_WORKSPACE_NAME);
    }
    const name = picked.name;
    workspace = name;
    if (picked.state === "saved" || picked.state === "saved_at_limit") {
      onStep("wake");
      await deps.wakeWorkspace(name);
    }
    onStep("connect");
    environmentId = await deps.connectMachine(name, (userCode) => onStep("approve", userCode));
  }
  onStep("project");
  deps.start(await deps.ensureProject(environmentId), workspace);
}
