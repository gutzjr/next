import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const mocks = vi.hoisted(() => ({ primary: "env-here" as string | null }));

vi.mock(import("~/state/environments"), async (original) => ({
  ...(await original()),
  usePrimaryEnvironmentId: (() => mocks.primary) as never,
}));

import "~/index.css";
import { render, stubGlobal } from "../../../test/render";
import { AppAtomRegistryProvider, appAtomRegistry } from "../../rpc/atomRegistry";
import { BranchToolbarEnvironmentSelector } from "../BranchToolbarEnvironmentSelector";
import { addSshRequestedAtom, useRunOnEntries } from "./runOnEntries";

const HERE = EnvironmentId.make("env-here");

/** A new thread on the only machine: nothing to switch to. */
function OneMachine({ enabled = true }: { readonly enabled?: boolean }) {
  return (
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
      entries={useRunOnEntries(enabled)}
    />
  );
}

const show = (enabled?: boolean) =>
  render(
    <AppAtomRegistryProvider>
      <OneMachine {...(enabled === undefined ? {} : { enabled })} />
    </AppAtomRegistryProvider>,
  );
const options = () =>
  page
    .getByRole("option")
    .elements()
    .map((element) => element.textContent?.trim());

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
