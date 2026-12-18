import "~/index.css";
import { createMemoryHistory } from "@tanstack/react-router";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  type AgentdWorkspace,
  ORCHESTRATION_V2_WS_METHODS,
  ProjectId,
  ThreadId,
  WS_METHODS,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The route loads ChatView lazily, and its first transform takes seconds; importing it here
// keeps that out of the test's timeout.
import "~/components/ChatView";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import { agentdEnvironment } from "~/lib/agentdState";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { readProject } from "~/state/entities";
import {
  ENVIRONMENT_ID,
  PROJECT_ID,
  answerRpc,
  installFakeEnvironment,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { act, render, stubGlobal } from "../../test/render";
import {
  chooseCloud,
  confirmCloud,
  setRunOnTarget,
  startRunOn,
  useRunOnStore,
} from "./agentd/cloudRun";

// The socket is the only fake layer.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

// The one fake machine is also the cloud workspace: Cloud's thread starts in its home folder.
const HOME = ProjectId.make("project-home");
const ACCOUNT = "me@example.com";

/**
 * LibraOS Engine with one running workspace, held here as this same machine. `connected` holds
 * Engine's answer about that connection, so the Send waits on it.
 */
function cloudWorkspace(connected: Promise<void>) {
  const workspace: AgentdWorkspace = {
    name: "cloud",
    state: "running",
    localKey: true,
    pricePerHour: 0.15,
    limitPerDay: 2,
    limitPerMonth: 20,
    currency: "USD",
    repo: null,
    problem: null,
    limitReached: null,
    spentToday: 0,
    spentMonth: 0,
  };
  const launches: unknown[] = [];
  const control = { listFails: false };
  const stack = new DisposableStack();
  stack.use(
    answerRpc(WS_METHODS.libraosGatewayStatus, () =>
      Effect.succeed({
        connected: true,
        models: [],
        agentd: null,
        account: { email: ACCOUNT, workspace: "Me" },
        signIn: null,
        notice: null,
      }),
    ),
  );
  stack.use(
    answerRpc(WS_METHODS.agentdWorkspaces, () =>
      Effect.sync(() =>
        control.listFails
          ? { state: "failed", error: { code: "failed", message: "Temporary outage" } }
          : { state: "listed", workspaces: [workspace] },
      ),
    ),
  );
  stack.use(
    answerRpc(WS_METHODS.agentdWorkspaceMachine, () =>
      Effect.promise(() => connected).pipe(
        Effect.as({ kind: "status", name: workspace.name, environmentId: ENVIRONMENT_ID }),
      ),
    ),
  );
  stack.use(
    answerRpc(WS_METHODS.filesystemBrowse, () =>
      Effect.succeed({ parentPath: "/workspace/home", entries: [] }),
    ),
  );
  stack.use(
    answerRpc(ORCHESTRATION_V2_WS_METHODS.launchThread, (input: unknown) => {
      launches.push(input);
      return Effect.never;
    }),
  );
  stack.defer(() => {
    useRunOnStore.setState({ targets: {}, progress: {}, resend: null, confirming: null });
    localStorage.removeItem("libraos:run-on-cloud:v1");
  });
  return { control, launches, [Symbol.dispose]: () => stack.dispose() };
}

function newDraft(name: string) {
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const draftId = DraftId.make(name);
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, {
      threadId: ThreadId.make(`thread-${name}`),
      envMode: "local",
    });
  return draftId;
}

async function mount(draftId: DraftId) {
  const router = getRouter(createMemoryHistory({ initialEntries: [`/draft/${draftId}`] }));
  await router.load();
  await using stack = new AsyncDisposableStack();
  // AppRoot brings its own router.
  stack.use(await render(<AppRoot router={router} />, { router: false }));
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();
  await vi.waitFor(() => expect(readProject(scopeProjectRef(ENVIRONMENT_ID, HOME))).toBeTruthy());
  return stack.move();
}

const pickCloud = (draftId: DraftId) =>
  act(() => {
    chooseCloud(draftId, ACCOUNT);
    confirmCloud({ perDay: 2, perMonth: 20 });
  });

async function type(text: string) {
  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("{End}");
  await cdp().send("Input.insertText", { text });
  await vi.waitFor(() => expect(composerText()).toContain(text.trim()));
}

const composerText = () => page.getByTestId("composer-editor").element().textContent;

const projectOf = (draftId: DraftId) =>
  useComposerDraftStore.getState().getDraftSession(draftId)?.projectId;

const connecting = (draftId: DraftId) =>
  vi.waitFor(() => expect(useRunOnStore.getState().progress[draftId]?.step).toBe("connect"));

it("drops a Cloud send when Run on changes before the workspace is ready", async () => {
  using _environment = installFakeEnvironment([], { extraProjects: [{ id: HOME, title: "home" }] });
  const connected = Promise.withResolvers<void>();
  using cloud = cloudWorkspace(connected.promise);
  const draftId = newDraft("run-on-moved");
  await using _app = await mount(draftId);

  await pickCloud(draftId);
  await type("Original request");
  // What Send does for a draft whose Run on is Cloud, keeping the run to wait for.
  const run = startRunOn({
    draftId,
    engine: ENVIRONMENT_ID,
    source: readProject(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID))!,
  });
  await connecting(draftId);
  // What picking this machine in Run on does; the person then goes on typing for it.
  await act(() => setRunOnTarget(draftId, null));
  await type(" LOCAL-ONLY-EDIT");
  await act(async () => {
    connected.resolve();
    await run;
  });

  expect(projectOf(draftId)).toBe(PROJECT_ID);
  expect(useRunOnStore.getState()).toMatchObject({ progress: {}, resend: null });
  expect(cloud.launches).toHaveLength(0);

  // Cloud chosen again and sent, the draft goes there as it now stands.
  await pickCloud(draftId);
  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
  expect(JSON.stringify(cloud.launches[0])).toContain("Original request LOCAL-ONLY-EDIT");
  expect(JSON.stringify(cloud.launches[0])).toContain(HOME);
});

it("keeps edits made while the workspace gets ready for another Send", async () => {
  using _environment = installFakeEnvironment([], { extraProjects: [{ id: HOME, title: "home" }] });
  const connected = Promise.withResolvers<void>();
  using cloud = cloudWorkspace(connected.promise);
  const draftId = newDraft("run-on-edited");
  await using _app = await mount(draftId);

  await pickCloud(draftId);
  await type("Original request");
  await userEvent.keyboard("{Enter}");
  await connecting(draftId);
  await type(" UNFINISHED");
  connected.resolve();

  await expect
    .element(
      page.getByText("Draft changed while preparing this message. Review it and send again."),
    )
    .toBeVisible();
  expect(projectOf(draftId)).toBe(HOME);
  expect(cloud.launches).toHaveLength(0);
  expect(composerText()).toBe("Original request UNFINISHED");

  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
  expect(JSON.stringify(cloud.launches[0])).toContain("Original request UNFINISHED");
  expect(JSON.stringify(cloud.launches[0])).toContain(HOME);
});

/** The desktop app, where Run on offers Cloud; set once the app is up, as its shell reads it. */
function desktopApp() {
  return stubGlobal(
    "desktopBridge",
    new Proxy(
      {},
      {
        get(_target, name) {
          if (name === "getLocalEnvironmentBootstraps") return () => [];
          if (name === "getLocalEnvironmentEnabled") return () => true;
          if (name === "getWindowZoomFactor") return () => 1;
          if (typeof name === "string" && name.startsWith("on")) return () => () => {};
          return undefined;
        },
      },
    ),
  );
}

/** A Git repository, so the narrow composer folds Run on into its run-context menu. */
function gitRepository() {
  const local = {
    isRepo: true,
    hasPrimaryRemote: false,
    isDefaultRef: true,
    refName: "main",
    hasWorkingTreeChanges: false,
    workingTree: { files: [], insertions: 0, deletions: 0 },
  };
  return answerRpc(WS_METHODS.subscribeVcsStatus, () =>
    Stream.concat(Stream.make({ _tag: "snapshot", local, remote: null }), Stream.never),
  );
}

// The wide strip has its own Run on; a narrow one folds it into the run-context menu, which names
// the machine only while it can change.
const PICKERS = {
  wide: {
    trigger: () => page.getByRole("combobox", { name: "Run on" }),
    option: (name: string) => page.getByRole("option", { name, exact: true }),
    here: "Render scenarios",
  },
  compact: {
    trigger: () =>
      page.elementLocator(
        document.querySelector('[data-composer-shortcut="composer.host composer.workspace"]')!,
      ),
    option: (name: string) => page.getByRole("menuitemradio", { name, exact: true }),
    here: "Current checkout",
  },
} as const;

async function mountWithPicker(draftId: DraftId, layout: keyof typeof PICKERS) {
  await page.viewport(layout === "wide" ? 1400 : 420, 900);
  await using stack = new AsyncDisposableStack();
  if (layout === "compact") stack.use(gitRepository());
  stack.use(await mount(draftId));
  stack.use(desktopApp());
  // Render again now that the desktop bridge is there, with Engine's workspaces read.
  await act(() =>
    useComposerDraftStore.getState().setDraftThreadContext(draftId, { envMode: "worktree" }),
  );
  await act(() =>
    useComposerDraftStore.getState().setDraftThreadContext(draftId, { envMode: "local" }),
  );
  await act(() =>
    appAtomRegistry.refresh(
      agentdEnvironment.workspaces({ environmentId: ENVIRONMENT_ID, input: {} }),
    ),
  );
  const picker = PICKERS[layout];
  await picker.trigger().click();
  await picker.option("Cloud").click();
  await page.getByRole("button", { name: "Use Cloud" }).click();
  await expect.element(picker.trigger()).toHaveTextContent("Cloud");
  const app = stack.move();
  return { picker, [Symbol.asyncDispose]: () => app.disposeAsync() };
}

const launchText = (launch: unknown) => JSON.stringify(launch);

it.each(["wide", "compact"] as const)(
  "after a failed workspace list, Run on still reads Cloud, and picking this machine sends here (%s)",
  async (layout) => {
    using _environment = installFakeEnvironment([], {
      extraProjects: [{ id: HOME, title: "home" }],
    });
    using cloud = cloudWorkspace(Promise.resolve());
    const draftId = newDraft(`run-on-outage-${layout}`);
    await using app = await mountWithPicker(draftId, layout);

    await type("First message");
    cloud.control.listFails = true;
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText("Temporary outage")).toBeVisible();
    // Send would retry Cloud, so Run on says Cloud, not this machine.
    await expect.element(app.picker.trigger()).toHaveTextContent("Cloud");

    await app.picker.trigger().click();
    await app.picker.option("Render scenarios").click();
    await expect.element(app.picker.trigger()).toHaveTextContent(app.picker.here);
    expect(useRunOnStore.getState()).toMatchObject({ targets: {}, progress: {} });

    cloud.control.listFails = false;
    await type(" for this computer");
    await page.getByRole("button", { name: "Submit message", exact: true }).click();
    await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
    expect(launchText(cloud.launches[0])).toContain("First message for this computer");
    expect(launchText(cloud.launches[0])).toContain(PROJECT_ID);
    expect(launchText(cloud.launches[0])).not.toContain(HOME);
    expect(projectOf(draftId)).toBe(PROJECT_ID);
  },
);

it("Retry after a failed workspace list starts the thread in Cloud", async () => {
  using _environment = installFakeEnvironment([], { extraProjects: [{ id: HOME, title: "home" }] });
  using cloud = cloudWorkspace(Promise.resolve());
  const draftId = newDraft("run-on-outage-retry");
  await using _app = await mountWithPicker(draftId, "wide");

  await type("Cloud request");
  cloud.control.listFails = true;
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByText("Temporary outage")).toBeVisible();

  cloud.control.listFails = false;
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
  expect(launchText(cloud.launches[0])).toContain("Cloud request");
  expect(launchText(cloud.launches[0])).toContain(HOME);
  expect(projectOf(draftId)).toBe(HOME);
});
