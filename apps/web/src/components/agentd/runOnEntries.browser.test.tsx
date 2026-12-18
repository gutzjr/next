import {
  type AgentdWorkspace,
  type AgentdWorkspaceDefaults,
  EnvironmentId,
  ProjectId,
} from "@t3tools/contracts";
import { expect, it, onTestFinished, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const mocks = vi.hoisted(() => ({
  primary: "env-here" as string | null,
  account: null as string | null,
  workspaces: null as { state: "listed"; workspaces: AgentdWorkspace[] } | null,
  defaults: null as AgentdWorkspaceDefaults | null,
  environments: [] as unknown[],
}));

vi.mock(import("~/state/environments"), async (original) => ({
  ...(await original()),
  usePrimaryEnvironmentId: (() => mocks.primary) as never,
  useEnvironments: (() => ({ environments: mocks.environments })) as never,
}));
vi.mock("~/lib/agentdState", () => ({
  agentdEnvironment: {},
  useAgentdWorkspaces: (target: string | null) => ({ data: target ? mocks.workspaces : null }),
  useAgentdWorkspaceDefaults: (target: string | null) => ({
    data: target ? mocks.defaults : null,
  }),
}));
vi.mock("~/lib/libraosGatewayState", () => ({
  openLibraosSignInPage: () => {},
  useLibraosGateway: (target: string | null) => ({
    data: target && mocks.account ? { account: { email: mocks.account, workspace: "" } } : null,
  }),
}));

import "~/index.css";
import { act, render, stubGlobal } from "../../../test/render";
import type { DraftId } from "../../composerDraftStore";
import { AppAtomRegistryProvider, appAtomRegistry } from "../../rpc/atomRegistry";
import { BranchToolbarEnvironmentSelector } from "../BranchToolbarEnvironmentSelector";
import { CloudRunConfirmHost } from "./CloudRunConfirm";
import { readCloudAccount, setRunOnTarget, useRunOnStore } from "./cloudRun";
import { addSshRequestedAtom, useRunOnEntries } from "./runOnEntries";

const HERE = EnvironmentId.make("env-here");
const DRAFT = "draft-1" as DraftId;

/** A new thread on the only machine: nothing to switch to. */
function OneMachine({
  enabled = true,
  project = null,
}: {
  readonly enabled?: boolean;
  readonly project?: Parameters<typeof useRunOnEntries>[1];
}) {
  return (
    <>
      <BranchToolbarEnvironmentSelector
        envLocked={false}
        environmentId={HERE}
        availableEnvironments={[
          {
            environmentId: HERE,
            projectId: ProjectId.make("project"),
            label: "This laptop",
            machine: "laptop",
            isPrimary: true,
          },
        ]}
        entries={useRunOnEntries(enabled ? DRAFT : null, project)}
      />
      <CloudRunConfirmHost />
    </>
  );
}

const show = (enabled?: boolean, project?: Parameters<typeof useRunOnEntries>[1]) =>
  render(
    <AppAtomRegistryProvider>
      <OneMachine {...(enabled === undefined ? {} : { enabled })} project={project ?? null} />
    </AppAtomRegistryProvider>,
  );
const options = () =>
  page
    .getByRole("option")
    .elements()
    .map((element) => element.textContent?.trim());

/** LibraOS Engine here lists workspaces (none yet) and can open one for the signed-in account. */
function cloudOffered(pricePerHour: number | null) {
  mocks.account = "me@example.com";
  mocks.workspaces = { state: "listed", workspaces: [] };
  mocks.defaults = {
    state: "read",
    credential: "account",
    gateway: null,
    agreementAccepted: true,
    availableUsd: null,
    pricePerHour,
    limitPerDay: null,
    limitPerMonth: null,
    currency: "USD",
    canOpen: true,
    reason: null,
  };
  onTestFinished(() => {
    mocks.account = null;
    mocks.workspaces = null;
    mocks.defaults = null;
    localStorage.clear();
    useRunOnStore.setState({ targets: {}, progress: {}, resend: null, confirming: null });
  });
}

it("offers cloud workspaces and SSH on the only machine, and keeps the machine", async () => {
  using _bridge = stubGlobal("desktopBridge", {});
  await using screen = await show();
  const trigger = screen.getByRole("combobox", { name: "Run on" });

  await trigger.click();
  await expect.poll(options).toEqual(["This laptop", "Cloud workspaces…", "Add SSH connection…"]);
  await page.getByRole("option", { name: "Cloud workspaces…" }).click();
  await expect.poll(() => screen.router?.state.location.pathname).toBe("/machines");
  expect(screen.router?.state.location.hash).toBe("agentd-workspaces");
  await expect.element(trigger).toHaveTextContent("This laptop");

  // By keyboard too.
  await trigger.click();
  await expect.element(page.getByRole("option", { name: "This laptop" })).toHaveFocus();
  await userEvent.keyboard("{End}{Enter}");
  await expect.poll(() => screen.router?.state.location.pathname).toBe("/settings/connections");
  expect(appAtomRegistry.get(addSshRequestedAtom)).toBe(true);
  await expect.element(trigger).toHaveTextContent("This laptop");
});

it("offers no SSH in a browser", async () => {
  await using screen = await show();
  await screen.getByRole("combobox", { name: "Run on" }).click();
  await expect.poll(options).toEqual(["This laptop", "Cloud workspaces…"]);
});

it("has no menu for a started thread, or with nothing to offer", async () => {
  using _bridge = stubGlobal("desktopBridge", {});
  await using started = await show(false);
  await expect.element(started.getByText("This laptop")).toBeVisible();
  expect(started.getByRole("combobox").elements()).toHaveLength(0);
});

it("offers Cloud first, confirms its price and limits once, and selects it in place", async () => {
  using _bridge = stubGlobal("desktopBridge", {});
  cloudOffered(0.15);
  await using screen = await show();
  const trigger = screen.getByRole("combobox", { name: "Run on" });

  await trigger.click();
  await expect
    .poll(options)
    .toEqual(["Cloud", "This laptop", "Cloud workspaces…", "Add SSH connection…"]);
  await page.getByRole("option", { name: "Cloud", exact: true }).click();

  const dialog = page.getByRole("dialog");
  await expect
    .element(dialog.getByText("The workspace costs $0.15 an hour while it runs."))
    .toBeVisible();
  await expect.element(dialog.getByText("Models are billed separately.")).toBeVisible();
  await expect
    .element(
      dialog.getByText(
        "When it sits idle, the workspace is saved. A saved workspace costs nothing.",
      ),
    )
    .toBeVisible();
  await expect.element(page.getByLabelText("Limit a day (USD)")).toHaveValue("2");
  await expect.element(page.getByLabelText("Limit a month (USD)")).toHaveValue("20");
  await page.getByLabelText("Limit a day (USD)").fill("3");
  await page.getByRole("button", { name: "Use Cloud" }).click();

  await expect.element(dialog).not.toBeInTheDocument();
  await expect.element(trigger).toHaveTextContent("Cloud");
  expect(screen.router?.state.location.pathname).toBe("/");
  expect(readCloudAccount("me@example.com")).toEqual({ perDay: 3, perMonth: 20 });

  // Chosen again later, it is selected with no second confirmation.
  await act(() => setRunOnTarget(DRAFT, null));
  await expect.element(trigger).toHaveTextContent("This laptop");
  await trigger.click();
  await page.getByRole("option", { name: "Cloud", exact: true }).click();
  await expect.element(trigger).toHaveTextContent("Cloud");
  expect(page.getByRole("dialog").elements()).toHaveLength(0);
});

it("says plainly when the price isn't known, and Cancel leaves the machine chosen", async () => {
  using _bridge = stubGlobal("desktopBridge", {});
  cloudOffered(null);
  await using screen = await show();
  const trigger = screen.getByRole("combobox", { name: "Run on" });

  await trigger.click();
  await page.getByRole("option", { name: "Cloud", exact: true }).click();
  await expect
    .element(page.getByText("LibraOS hasn’t said what the workspace costs while it runs yet."))
    .toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  await expect.element(trigger).toHaveTextContent("This laptop");
  expect(readCloudAccount("me@example.com")).toBeNull();
});

/** Another machine saved here, without the project. */
const machine = (id: string, label: string, phase: string) => ({
  environmentId: EnvironmentId.make(id),
  label,
  connection: { phase },
  serverConfig: { environment: { platform: { machine: "server" } }, settings: {} },
});

it("lists every other machine, and says why one can't take the project", async () => {
  mocks.environments = [
    machine("env-here", "This laptop", "connected"),
    machine("env-box", "Cloud box", "connected"),
    machine("env-old", "Old laptop", "offline"),
  ];
  onTestFinished(() => {
    mocks.environments = [];
    useRunOnStore.setState({ targets: {}, progress: {}, resend: null, confirming: null });
  });
  const repository = {
    environmentId: HERE,
    repositoryIdentity: { locator: { remoteUrl: "https://github.com/example/app.git" } },
  } as never;
  await using screen = await show(true, repository);
  const trigger = screen.getByRole("combobox", { name: "Run on" });

  await trigger.click();
  await expect
    .poll(options)
    .toEqual(["This laptop", "Cloud box", "Old laptopNot connected", "Cloud workspaces…"]);
  await expect
    .element(page.getByRole("option", { name: /Old laptop/ }))
    .toHaveAttribute("aria-disabled", "true");
  await page.getByRole("option", { name: "Cloud box" }).click();
  await expect.element(trigger).toHaveTextContent("Cloud box");
  expect(useRunOnStore.getState().targets[DRAFT]).toEqual({
    kind: "machine",
    environmentId: "env-box",
  });
  expect(screen.router?.state.location.pathname).toBe("/");
});

it("says a project with no Git remote can't be cloned on another machine", async () => {
  mocks.environments = [machine("env-box", "Cloud box", "connected")];
  onTestFinished(() => {
    mocks.environments = [];
  });
  await using screen = await show(true, { environmentId: HERE, repositoryIdentity: null } as never);
  await screen.getByRole("combobox", { name: "Run on" }).click();
  await expect
    .poll(options)
    .toEqual([
      "This laptop",
      "Cloud boxThis project has no Git remote to clone there",
      "Cloud workspaces…",
    ]);
});
