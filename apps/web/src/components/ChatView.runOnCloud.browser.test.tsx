import "~/index.css";
import { createMemoryHistory } from "@tanstack/react-router";
import {
  BearerConnectionCredential,
  BearerConnectionProfile,
  BearerConnectionRegistration,
  BearerConnectionTarget,
} from "@t3tools/client-runtime/connection";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  type AgentdWorkspace,
  type AgentdWorkspaceActionInput,
  EnvironmentId,
  type OrchestrationProjectShell,
  type OrchestrationV2ShellStreamItem,
  ORCHESTRATION_V2_WS_METHODS,
  ProjectId,
  type ProjectMutation,
  ProviderInstanceId,
  type ServerConfig,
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
import { environmentCatalog } from "~/connection/catalog";
import { getRouter } from "~/router";
import { agentdEnvironment } from "~/lib/agentdState";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { readProject } from "~/state/entities";
import { readEnvironment } from "~/state/environments";
import {
  CLAUDE_PROVIDER,
  CODEX_PROVIDER,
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

// Provider instances a machine leaves out of its config, by environment id.
const hiddenProviders = vi.hoisted(() => new Map<string, ReadonlyArray<string>>());

// The socket is the only fake layer. Each connection is the machine it was added as, all served
// by the same fake socket.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  const driver: FakeDriver = {
    ...fakeDriver,
    connect: (entry) =>
      fakeDriver.connect(entry).pipe(
        Effect.map((lease) => {
          const { environmentId, label } = entry.target;
          const own = (config: ServerConfig) => ({
            ...config,
            environment: { ...config.environment, environmentId, label },
            providers: config.providers.filter(
              (provider) => !hiddenProviders.get(environmentId)?.includes(provider.instanceId),
            ),
          });
          const subscribeServerConfig = () =>
            Stream.map(lease.session.subscribeServerConfig(), (event) =>
              event.type === "snapshot" ? { ...event, config: own(event.config) } : event,
            );
          const client = new Proxy(lease.session.client, {
            get: (original, key) =>
              key === WS_METHODS.subscribeServerConfig
                ? subscribeServerConfig
                : Reflect.get(original, key),
          });
          return {
            ...lease,
            prepared: { ...lease.prepared, environmentId, label },
            session: {
              ...lease.session,
              client,
              initialConfig: Effect.map(lease.session.initialConfig, own),
              subscribeServerConfig,
            },
          };
        }),
      ),
  };
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, driver) };
});

vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

// The one fake machine is also the cloud workspace: Cloud's thread starts in its home folder.
const HOME = ProjectId.make("project-home");
const ACCOUNT = "me@example.com";

/**
 * LibraOS Engine with one running workspace, held here as `machine` (by default this same
 * machine). `connected` holds Engine's answer about that connection, so the Send waits on it.
 */
function cloudWorkspace(connected: Promise<void>, machine: EnvironmentId = ENVIRONMENT_ID) {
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
  const machineActions: string[] = [];
  stack.use(
    answerRpc(WS_METHODS.agentdWorkspaceMachine, (input: { readonly action: string }) => {
      machineActions.push(input.action);
      return Effect.promise(() => connected).pipe(
        Effect.as({ kind: "status", name: workspace.name, environmentId: machine }),
      );
    }),
  );
  stack.use(
    answerRpc(WS_METHODS.agentdWorkspaceAction, (input: AgentdWorkspaceActionInput) =>
      Effect.succeed(
        input.action === "checkout"
          ? { kind: "checked_out", name: input.name, repo: input.repo }
          : { kind: "workspace", workspace },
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
  return { control, launches, machineActions, [Symbol.dispose]: () => stack.dispose() };
}

function newDraft(name: string, projectId = PROJECT_ID, branch: string | null = null) {
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const draftId = DraftId.make(name);
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, projectId), draftId, {
      threadId: ThreadId.make(`thread-${name}`),
      envMode: "local",
      ...(branch === null ? {} : { branch }),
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

// The workspace as its own machine, with no project yet: a GitHub draft is checked out there, and
// one with no repository starts in its home folder.
const CLOUD = EnvironmentId.make("environment-cloud");
const WIDGET = ProjectId.make("project-widget");
const widgetIdentity = {
  canonicalKey: "github.com/alice/widget",
  locator: {
    source: "git-remote",
    remoteName: "origin",
    remoteUrl: "https://github.com/alice/widget.git",
  },
} as const;
const widget = { id: WIDGET, title: "widget", repositoryIdentity: widgetIdentity };

/**
 * Adds the workspace as a machine. It answers a project's creation at once, while the project
 * reaches this app through the live updates, which the server batches: unless it is to come
 * first, it comes only when the test calls `publish`.
 */
async function freshCloudMachine(projectFirst: boolean) {
  const AT = "2026-12-15T19:12:28.000Z";
  const update = Promise.withResolvers<OrchestrationV2ShellStreamItem>();
  const created = Promise.withResolvers<OrchestrationProjectShell>();
  await using stack = new AsyncDisposableStack();
  stack.use(
    answerRpc(ORCHESTRATION_V2_WS_METHODS.subscribeShell, () =>
      Stream.concat(
        Stream.fromIterable<OrchestrationV2ShellStreamItem>([
          {
            kind: "snapshot",
            snapshot: {
              schemaVersion: 1,
              snapshotSequence: 1,
              projects: [],
              threads: [],
              archivedThreads: [],
            },
          },
          { kind: "synchronized" },
        ]),
        Stream.concat(Stream.fromEffect(Effect.promise(() => update.promise)), Stream.never),
      ),
    ),
  );
  const publish = async (project: OrchestrationProjectShell) => {
    update.resolve({ kind: "project.updated", sequence: 2, project });
    await vi.waitFor(() => expect(readProject(scopeProjectRef(CLOUD, project.id))).toBeTruthy());
  };
  stack.use(
    answerRpc(WS_METHODS.projectsMutate, (input: ProjectMutation) => {
      if (input.type !== "project.create") return Effect.never;
      // As the server first sends it: the repository identity follows once resolved.
      const project: OrchestrationProjectShell = {
        id: input.projectId,
        title: input.title,
        workspaceRoot: input.workspaceRoot,
        repositoryIdentity: null,
        defaultModelSelection: null,
        scripts: [],
        createdAt: AT,
        updatedAt: AT,
      };
      created.resolve(project);
      const answer = { ...project, deletedAt: null };
      return projectFirst
        ? Effect.promise(() => publish(project).then(() => answer))
        : Effect.succeed(answer);
    }),
  );
  const branches: unknown[] = [];
  stack.use(
    answerRpc(WS_METHODS.vcsRefreshStatus, () =>
      Effect.succeed({ isRepo: true, refName: "main", hasWorkingTreeChanges: false }),
    ),
  );
  stack.use(
    answerRpc(WS_METHODS.vcsSwitchRef, (input: { readonly refName: string }) => {
      branches.push(input.refName);
      return Effect.succeed({ refName: input.refName.replace(/^origin\//, "") });
    }),
  );
  const base = { environmentId: CLOUD, label: "Cloud", connectionId: "in-memory-test" };
  const registered = await runAtomCommand(
    appAtomRegistry,
    environmentCatalog.register,
    new BearerConnectionRegistration({
      target: new BearerConnectionTarget(base),
      profile: new BearerConnectionProfile({
        ...base,
        httpBaseUrl: window.location.origin,
        wsBaseUrl: window.location.origin.replace(/^http/, "ws"),
      }),
      credential: new BearerConnectionCredential({ token: "fake-test-only" }),
    }),
    { reportFailure: false },
  );
  expect(registered._tag).toBe("Success");
  stack.defer(async () => {
    await runAtomCommand(appAtomRegistry, environmentCatalog.remove, CLOUD, {
      reportFailure: false,
    });
  });
  await vi.waitFor(() => expect(readEnvironment(CLOUD)?.connection.phase).toBe("connected"));
  const machine = stack.move();
  return {
    created: created.promise,
    publish,
    branches,
    [Symbol.asyncDispose]: () => machine.disposeAsync(),
  };
}

it.each([
  { draft: "GitHub", branch: null, order: "project first" },
  { draft: "GitHub", branch: null, order: "answer first" },
  { draft: "GitHub", branch: "topic", order: "project first" },
  { draft: "GitHub", branch: "topic", order: "answer first" },
  { draft: "home", branch: null, order: "project first" },
  { draft: "home", branch: null, order: "answer first" },
] as const)(
  "the first Send starts one thread in a new $draft project on Cloud, branch $branch ($order)",
  async ({ draft, branch, order }) => {
    using _environment = installFakeEnvironment([], {
      extraProjects: [{ id: HOME, title: "home" }, widget],
    });
    using cloud = cloudWorkspace(Promise.resolve(), CLOUD);
    const draftId = newDraft(
      `run-on-new-${draft}-${branch}-${order.replace(" ", "-")}`,
      draft === "GitHub" ? WIDGET : PROJECT_ID,
      branch,
    );
    await using _app = await mount(draftId);
    await using machine = await freshCloudMachine(order === "project first");

    await pickCloud(draftId);
    await type("First message");
    await userEvent.keyboard("{Enter}");
    const created = await machine.created;
    expect(created.workspaceRoot).toBe(
      draft === "GitHub" ? "/workspace/home/src/widget" : "/workspace/home",
    );
    if (order === "answer first") {
      await act(async () => {
        await machine.created;
      });
      // Not on the project yet, so not sent.
      expect(projectOf(draftId)).not.toBe(created.id);
      expect(cloud.launches).toHaveLength(0);
      await act(() => machine.publish(created));
    }

    await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
    expect(cloud.launches[0]).toMatchObject({
      projectId: created.id,
      initialMessage: { text: "First message" },
      workspaceStrategy: branch === null ? { type: "root" } : { type: "root", branch },
    });
    expect(machine.branches).toEqual(branch === null ? [] : [`origin/${branch}`]);
    expect(useComposerDraftStore.getState().getDraftSession(draftId)).toMatchObject({
      environmentId: CLOUD,
      projectId: created.id,
      branch,
    });
    expect(page.getByText("Choose a project first").elements()).toHaveLength(0);
  },
);

it("keeps the model sent with when the workspace lacks its provider, says so, and sends nothing else", async () => {
  using _environment = installFakeEnvironment([], {
    extraProjects: [{ id: HOME, title: "home" }],
    providers: [CODEX_PROVIDER, CLAUDE_PROVIDER],
  });
  // As a workspace without the LibraOS Gateway agents (core#2069): Claude is on this machine only.
  hiddenProviders.set(CLOUD, ["claudeAgent"]);
  using _hidden = { [Symbol.dispose]: () => hiddenProviders.delete(CLOUD) };
  using cloud = cloudWorkspace(Promise.resolve(), CLOUD);
  const draftId = newDraft("run-on-missing-provider");
  useComposerDraftStore
    .getState()
    .setModelSelection(
      draftId,
      { instanceId: ProviderInstanceId.make("claudeAgent"), model: "claude-opus-4-6" },
      { explicit: true },
    );
  await using _app = await mount(draftId);
  await using machine = await freshCloudMachine(true);

  await pickCloud(draftId);
  await type("First message");
  await userEvent.keyboard("{Enter}");
  await machine.created;

  await expect.element(page.getByText("Claude isn’t on Cloud")).toBeVisible();
  await expect
    .element(page.getByText(/This thread keeps Claude Opus 4\.6 and won’t switch/))
    .toBeVisible();
  await expect.element(page.getByRole("button", { name: "Retry" })).toBeVisible();
  // The draft is on the workspace with the model it was sent with, and nothing went out.
  expect(useComposerDraftStore.getState().getDraftSession(draftId)?.environmentId).toBe(CLOUD);
  expect(
    useComposerDraftStore.getState().getComposerDraft(draftId)?.modelSelectionByProvider[
      ProviderInstanceId.make("claudeAgent")
    ]?.model,
  ).toBe("claude-opus-4-6");
  expect(cloud.launches).toHaveLength(0);
  // The composer shows the chosen model, never the workspace's own provider in its place.
  const picker = () =>
    document.querySelector("[data-chat-provider-model-picker]")?.getAttribute("aria-label") ?? "";
  await vi.waitFor(() => expect(picker()).toContain("claude-opus-4-6"));
  expect(picker()).not.toContain("GPT");
  await userEvent.keyboard("{Enter}");
  expect(cloud.launches).toHaveLength(0);
});

it("connects a held workspace again when the LibraOS model sent with needs agents it lacks", async () => {
  using _environment = installFakeEnvironment([], { extraProjects: [{ id: HOME, title: "home" }] });
  using cloud = cloudWorkspace(Promise.resolve());
  const draftId = newDraft("run-on-held-without-gateway");
  await using _app = await mount(draftId);
  await pickCloud(draftId);
  await type("First message");

  // A Codex model: the workspace, already this machine, is used as it is.
  await act(() =>
    startRunOn({
      draftId,
      engine: ENVIRONMENT_ID,
      source: readProject(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID))!,
      selection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.5" },
    }),
  );
  expect(cloud.machineActions).toEqual(["status"]);

  // A LibraOS model: the workspace has no Gateway agents, so Connect gives it its key.
  await act(() => setRunOnTarget(draftId, { kind: "cloud", account: ACCOUNT }));
  await act(() =>
    startRunOn({
      draftId,
      engine: ENVIRONMENT_ID,
      source: readProject(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID))!,
      selection: { instanceId: ProviderInstanceId.make("libraosClaude"), model: "fable" },
    }),
  );
  expect(cloud.machineActions.slice(1)).toEqual(["status", "connect"]);
});
