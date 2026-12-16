import "~/index.css";

import { RegistryProvider } from "@effect/atom-react";
import { EnvironmentId, type AgentdSchedule, type AgentdSchedules } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { AutomationsSettings } from "./AutomationsSettings";

const state = vi.hoisted(() => ({
  list: null as AgentdSchedules | null,
  sent: [] as Array<unknown>,
}));

const environmentId = EnvironmentId.make("automations-settings-environment");

vi.mock("../../lib/agentdState", async () => {
  const { Atom } = await import("effect/reactivity");
  const allowed = Atom.make(true);
  return {
    agentdEnvironment: { scheduleAction: { permissionAtom: () => allowed } },
    useAgentdSchedules: () => ({ data: state.list, error: null, refresh: () => {} }),
  };
});

vi.mock("../../state/environments", () => ({
  usePrimaryEnvironmentId: () => environmentId,
}));
vi.mock("../settings/settingsLayout", () => ({
  SettingsPageContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SettingsSection: ({ children }: { children: React.ReactNode }) => <section>{children}</section>,
}));
vi.mock("./WorkerReadiness", () => ({ useAgentdState: () => ({ state: "ready" }) }));

vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => async (value: unknown) => {
    state.sent.push(value);
    return { _tag: "Success", value: { kind: "done", nextDue: null } };
  },
}));

const schedule = (extra: Partial<AgentdSchedule> = {}): AgentdSchedule => ({
  name: "pr-review",
  source: "engine",
  where: "local",
  state: "disabled",
  enabled: false,
  cron: "0 9 * * 1-5",
  timezone: "UTC",
  nextDue: null,
  lastRun: null,
  clock: "local",
  owner: null,
  goal: "Review the open pull requests",
  repo: null,
  problem: null,
  ...extra,
});

const listed = (...schedules: AgentdSchedule[]): AgentdSchedules => ({
  state: "listed",
  schedules,
});

const ui = () => (
  <RegistryProvider>
    <AutomationsSettings />
  </RegistryProvider>
);

it("lists file and Engine automations; Disable sends the row's identity, and an off one shows its command", async () => {
  state.list = listed(
    schedule(),
    schedule({
      name: "deps",
      source: "file",
      state: "enabled",
      enabled: true,
      repo: "/work/app",
      nextDue: "2026-12-16T09:00:00Z",
      lastRun: { handoff: "hof-0123456789", state: "done", at: "2026-12-15T09:00:00Z" },
    }),
    schedule({ name: "nightly", source: "file", repo: "/work/app" }),
  );
  state.sent = [];
  await using screen = await render(ui());
  const engineRow = screen.getByRole("listitem", { name: "pr-review" });
  const fileRow = screen.getByRole("listitem", { name: "deps" });
  const offFileRow = screen.getByRole("listitem", { name: "nightly" });
  await expect.element(engineRow.getByText("Off")).toBeVisible();
  await expect.element(engineRow.getByText(/^Every weekday at 9:00/)).toBeVisible();
  await expect.element(engineRow.getByText("This computer")).toBeVisible();
  await expect.element(fileRow.getByText("On", { exact: true })).toBeVisible();
  await expect.element(fileRow.getByText(/^Next:/)).toBeVisible();
  await expect.element(fileRow.getByText(/^Last run:/)).toBeVisible();
  await expect.element(fileRow.getByText(/change or remove it in that file/)).toBeVisible();
  await expect
    .element(fileRow.getByRole("link", { name: "Open its task" }))
    .toHaveAttribute("href", "/agentd#agentd-task-hof-0123456789");

  await expect
    .element(engineRow.getByText("libraos-engine schedule enable pr-review", { exact: true }))
    .toBeVisible();
  await expect
    .element(
      offFileRow.getByText("libraos-engine schedule enable nightly --repo /work/app", {
        exact: true,
      }),
    )
    .toBeVisible();
  await expect.element(fileRow.getByText(/libraos-engine schedule enable/)).not.toBeInTheDocument();

  for (const name of ["Enable", "Run now", "Delete"])
    await expect.element(screen.getByRole("button", { name })).not.toBeInTheDocument();
  await expect.element(engineRow.getByRole("button", { name: "Disable" })).not.toBeInTheDocument();
  await fileRow.getByRole("button", { name: "Disable" }).click();
  expect(state.sent.map((sent) => (sent as { input: unknown }).input)).toEqual([
    { name: "deps", action: "disable", source: "file", repo: "/work/app" },
  ]);
});

it("lets a long goal be read in full", async () => {
  const goal = `Review the open pull requests. ${"Check each one against the style guide. ".repeat(8)}Then say which are ready.`;
  state.list = listed(schedule({ goal }));
  await using screen = await render(ui());
  const shown = screen.getByText(goal);
  await expect.element(shown).toHaveClass("line-clamp-2");
  await screen.getByRole("button", { name: "Show the whole goal" }).click();
  await expect.element(shown).not.toHaveClass("line-clamp-2");
  await expect
    .element(screen.getByRole("button", { name: "Show less" }))
    .toHaveAttribute("aria-expanded", "true");
});

it("says a newer Engine is needed when it can't list automations", async () => {
  state.list = { state: "engine-too-old" };
  await using screen = await render(ui());
  await expect.element(screen.getByText(/need a newer LibraOS Engine/)).toBeVisible();
});
