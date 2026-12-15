// @effect-diagnostics nodeBuiltinImport:off - a stand-in Engine, run by Node from a temporary home, answers `workspace dash`.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { vi } from "vite-plus/test";
import {
  AgentdNotFoundError,
  type AgentdWorkspace,
  type AgentdWorkspaceMachine,
  type AgentdWorkspaceMachineInput,
  type TerminalAttachStreamEvent,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { FetchHttpClient } from "effect/http";
import * as TestClock from "effect/testing/TestClock";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as TerminalManager from "../terminal/Manager.ts";
import { AgentdBridge } from "./AgentdBridge.ts";
import {
  startTestRelay,
  TEST_HOST_ID,
  TEST_HOST_TOKEN,
  TEST_REFRESH_TOKEN,
  TEST_SIGN_IN_TOKEN,
  TEST_USER_CODE,
} from "./relay/testRelay.ts";
import { ACCOUNT_SECRET_NAME } from "../gateway/deviceSignIn.ts";
import {
  AgentdWorkspaceSessions,
  dashLineOf,
  forwardLineOf,
  layer,
  layerWithRelease,
  sshCommandLine,
  typeBehindClear,
  withForwards,
} from "./AgentdWorkspaceSessions.ts";

const LINK = "http://127.0.0.1:41234/login?code=0123456789abcdef0123456789abcdef";

const CLEAR = String.raw`printf '\033[H\033[2J\033[3J'`;

describe("sshCommandLine", () => {
  it("clears, then replaces a posix shell with the SSH session, quoting the Engine's path", () => {
    expect(sshCommandLine("/opt/my engine/libraos-engine", "dev", "/bin/zsh")).toBe(
      `${CLEAR}; exec '/opt/my engine/libraos-engine' workspace ssh dev`,
    );
    expect(sshCommandLine("/tmp/it's/libraos-engine", "dev", "/bin/bash")).toBe(
      `${CLEAR}; exec '/tmp/it'\\''s/libraos-engine' workspace ssh dev`,
    );
  });

  it("uses each Windows shell's own clear and way to run a quoted path", () => {
    const engine = "C:\\Program Files\\LibraOS\\libraos-engine.exe";
    expect(sshCommandLine(engine, "dev", "C:\\Program Files\\PowerShell\\7\\pwsh.exe")).toBe(
      `Clear-Host; & '${engine}' workspace ssh dev`,
    );
    expect(sshCommandLine(engine, "dev", "C:\\Windows\\System32\\cmd.exe")).toBe(
      `cls & "${engine}" workspace ssh dev`,
    );
  });

  it("escapes for fish, whose single quotes take backslash escapes", () => {
    expect(sshCommandLine("/a\\b/it's", "dev", "/usr/bin/fish")).toBe(
      `${CLEAR}; exec '/a\\\\b/it\\'s' workspace ssh dev`,
    );
  });
});

describe("typeBehindClear", () => {
  const session = { threadId: "agentd-workspace-dev", terminalId: "ssh" };
  const LINE = "exec '/home/person/bin/libraos-engine' workspace ssh dev";

  /** A shell that echoes what is typed and, when `clears`, then runs the line's clear. */
  function fakeTerminal(clears: boolean) {
    const calls: string[] = [];
    let listener: ((event: TerminalAttachStreamEvent) => Effect.Effect<void>) | null = null;
    const output = (data: string) =>
      listener?.({ type: "output", threadId: session.threadId, terminalId: "ssh", data }) ??
      Effect.void;
    const terminals: Pick<
      TerminalManager.TerminalManager["Service"],
      "observeStream" | "write" | "clear"
    > = {
      observeStream: (_input, next) =>
        Effect.sync(() => {
          listener = next;
          calls.push("observe");
          return () => {
            listener = null;
            calls.push("stop");
          };
        }),
      write: ({ data }) =>
        Effect.gen(function* () {
          calls.push("write");
          yield* output(`person@computer ~ % ${data}`);
          if (clears) yield* output("\u001b[H\u001b[2J\u001b[3J");
        }),
      clear: () => Effect.sync(() => void calls.push("clear")),
    };
    return { calls, terminals };
  }

  it.effect("drops the echoed line once its clear has run, before handing over", () =>
    Effect.gen(function* () {
      const { calls, terminals } = fakeTerminal(true);
      yield* typeBehindClear(terminals, session, LINE);
      expect(calls).toEqual(["observe", "write", "stop", "clear"]);
    }),
  );

  it.effect("still drops it when no clear is seen, after a while", () =>
    Effect.gen(function* () {
      const { calls, terminals } = fakeTerminal(false);
      const fiber = yield* typeBehindClear(terminals, session, LINE).pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      expect(calls).toEqual(["observe", "write"]);
      yield* TestClock.adjust("5 seconds");
      yield* Fiber.join(fiber);
      expect(calls).toEqual(["observe", "write", "stop", "clear"]);
    }),
  );
});

describe("dashLineOf", () => {
  it("reads the one-time sign-in link", () => {
    const line = JSON.stringify({
      dash: { name: "dev", url: "http://127.0.0.1:41234", sign_in_url: LINK, pid: 7 },
    });
    expect(dashLineOf(line)).toEqual({ kind: "dash", address: "127.0.0.1:41234", signInUrl: LINK });
  });

  it("passes on Engine's refusal", () => {
    const line = JSON.stringify({
      error: { code: "agent_terminal", message: "Run this from your own terminal." },
    });
    expect(dashLineOf(line)).toEqual({
      kind: "error",
      error: { code: "agent_terminal", message: "Run this from your own terminal." },
    });
  });

  it("refuses a link that isn't the loopback sign-in link", () => {
    for (const sign_in_url of [
      "http://evil.example.com/login?code=0123456789abcdef0123456789abcdef",
      "http://127.0.0.1:41234/login?code=short",
      `${LINK}&next=http://example.com`,
    ])
      expect(dashLineOf(JSON.stringify({ dash: { sign_in_url } }))?.kind).toBe("error");
  });

  it("skips what isn't JSON", () => {
    expect(dashLineOf("starting tunnel…")).toBeNull();
  });
});

// Run as `node workspace dash NAME --json` from the home folder: one JSON line with the sign-in
// link, then it serves until its stdin closes, as Engine's dash does.
const FAKE_ENGINE = `
console.log(JSON.stringify({ dash: { name: process.argv[3], sign_in_url: ${JSON.stringify(LINK)} } }));
process.stdin.on("end", () => process.exit(0));
process.stdin.resume();
`;

describe("AgentdWorkspaceSessions dash", () => {
  const sessions = Effect.gen(function* () {
    const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "agentd-dash-"));
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => NodeFS.rmSync(home, { recursive: true, force: true })),
    );
    NodeFS.writeFileSync(NodePath.join(home, "workspace"), FAKE_ENGINE);
    const context = yield* Layer.build(layer.pipe(Layer.provide(ProcessRunner.layer))).pipe(
      Effect.provideService(AgentdBridge, { binary: Effect.succeed(process.execPath) } as never),
      Effect.provideService(ServerSecretStore.ServerSecretStore, {} as never),
      Effect.provideService(HostProcess.HomeDirectory, home),
      Effect.provide(Layer.mergeAll(FetchHttpClient.layer, NodeServices.layer)),
    );
    const service = Context.get(context, AgentdWorkspaceSessions);
    return (open: boolean, local: boolean) =>
      service
        .session({ name: "dev", kind: "dash", open }, local)
        .pipe(Effect.provideService(TerminalManager.TerminalManager, {} as never));
  });

  it.effect("gives this computer's desktop app the one-time link and its address", () =>
    Effect.gen(function* () {
      const session = yield* sessions;
      expect(yield* session(true, true)).toEqual({
        kind: "dash",
        address: "127.0.0.1:41234",
        signInUrl: LINK,
      });
      expect((yield* session(false, true)).kind).toBe("closed");
    }).pipe(Effect.scoped),
  );

  it.effect("gives any other client only the address, never the one-time link", () =>
    Effect.gen(function* () {
      const session = yield* sessions;
      const opened = yield* session(true, false);
      expect(opened).toEqual({ kind: "dash", address: "127.0.0.1:41234" });
      expect(JSON.stringify(opened)).not.toContain("code=");
      expect((yield* session(false, false)).kind).toBe("closed");
    }).pipe(Effect.scoped),
  );
});

describe("forwardLineOf", () => {
  it("reads where the forward listens on this computer", () => {
    const line = JSON.stringify({
      forward: {
        local_address: "127.0.0.1:3001",
        local_port: 3001,
        remote_port: 3000,
        requested_local_port: 3000,
        moved: true,
      },
    });
    expect(forwardLineOf(line, 3000)).toEqual({
      kind: "forward",
      port: 3000,
      localAddress: "127.0.0.1:3001",
    });
  });

  it("passes on Engine's refusal when nothing listens on the port", () => {
    const line = JSON.stringify({
      error: { code: "remote_not_listening", message: "Nothing listens on 3000 in dev." },
    });
    expect(forwardLineOf(line, 3000)).toEqual({
      kind: "error",
      error: { code: "remote_not_listening", message: "Nothing listens on 3000 in dev." },
    });
  });

  it("skips lines it doesn't know, and refuses an address that isn't this computer's", () => {
    expect(forwardLineOf(JSON.stringify({ ended: "stdin" }), 3000)).toBeNull();
    expect(forwardLineOf(JSON.stringify({ event: "refused" }), 3000)).toBeNull();
    expect(forwardLineOf("not json", 3000)).toBeNull();
    const elsewhere = JSON.stringify({ forward: { local_address: "0.0.0.0:3000" } });
    expect(forwardLineOf(elsewhere, 3000)?.kind).toBe("error");
  });
});

describe("withForwards", () => {
  it("marks this workspace's forwards and keeps one whose port is no longer listed", () => {
    const forwards = new Map([
      ["forward:dev:3000", "127.0.0.1:3000"],
      ["forward:dev:9229", "127.0.0.1:9229"],
      ["forward:dev2:8080", "127.0.0.1:8080"],
    ]);
    const listed = [
      { port: 8080, process: "node", localAddress: null },
      { port: 3000, process: "vite", localAddress: null },
    ];
    expect(withForwards("dev", listed, forwards)).toEqual([
      { port: 3000, process: "vite", localAddress: "127.0.0.1:3000" },
      { port: 8080, process: "node", localAddress: null },
      { port: 9229, process: null, localAddress: "127.0.0.1:9229" },
    ]);
  });
});

// Run as `node workspace exec NAME …` from the home folder: reads the script on its stdin and
// answers as the server's runner and `relay workspace` commands do inside. A file `scenario` makes
// it fail one way; every call is written to `calls`.
const FAKE_MACHINE_ENGINE = `
const fs = require("node:fs");
const [, , sub, name, ...rest] = process.argv;
const scenario = fs.existsSync("scenario") ? fs.readFileSync("scenario", "utf8").trim() : "";
const log = (entry) => fs.appendFileSync("calls", JSON.stringify(entry) + "\\n");
let stdin = "";
process.stdin.on("data", (chunk) => (stdin += chunk));
process.stdin.on("end", () => {
  log({ sub, name, rest, stdin });
  const launch = stdin.includes('STATE_KEY="$1"');
  if (scenario === "not_running") {
    process.stderr.write("workspace exec: workspace " + name + " is saved, not running, and workspace exec never wakes it: libraos-engine workspace wake " + name + " runs it\\n");
    process.exit(1);
  }
  if (scenario === "mismatch" && launch) {
    process.stderr.write("Checksum mismatch for t3-0.7.2-linux-x64.tar.gz: it is not the archive this app was built with, so it was not unpacked.\\n");
    process.exit(1);
  }
  const relay = fs.existsSync("adopted");
  if (launch) console.log(JSON.stringify({ remotePort: 3773, serverKind: "managed" }));
  else if (stdin.includes("relay workspace identity"))
    console.log(JSON.stringify({ environmentId: "env-ws", environmentKey: "PEM", hostKey: "HOSTKEY", relay }));
  else if (stdin.includes("relay workspace adopt")) {
    const grant = JSON.parse(stdin.split("\\n").find((line) => line.startsWith("{")));
    if (scenario === "adopt_fails") { process.stderr.write("cannot keep " + grant.hostToken + "\\n"); process.exit(1); }
    fs.writeFileSync("adopted", JSON.stringify(grant));
    console.log(JSON.stringify({ adopted: true, hostId: "h" }));
  } else if (stdin.includes("relay workspace pair")) {
    const grant = JSON.parse(fs.readFileSync("adopted", "utf8"));
    const host = scenario === "other_host" ? "fedcba9876543210fedcba9876543210" : grant.hostId;
    const fragment = new URLSearchParams({ token: "PAIRCODE123", relay: grant.consoleUrl, host, hk: "HOSTKEY", dt: "device-token" });
    console.log(JSON.stringify({ credential: "PAIRCODE123", pairingUrl: "https://" + host + ".relay.invalid/pair#" + fragment }));
  }
  else if (stdin.includes("relay workspace forget")) { fs.rmSync("adopted", { force: true }); console.log('{"forgotten":true}'); }
  else if (stdin.includes('{"stopped":true}')) console.log('{"stopped":true}');
  process.exit(0);
});
`;

const PIN = "a".repeat(64);
const RELEASE = {
  archiveVersion: "0.7.2",
  releaseBaseUrl: "https://releases.example.test/next",
  archiveSha256: { "linux-x64": PIN },
};

const workspace = (state: AgentdWorkspace["state"]): AgentdWorkspace => ({
  name: "dev",
  state,
  repo: null,
  problem: null,
  spentToday: null,
  spentMonth: null,
  limitPerDay: null,
  limitPerMonth: null,
  limitReached: null,
  pricePerHour: null,
  currency: "USD",
  localKey: true,
});

describe("AgentdWorkspaceSessions machine", () => {
  const machines = (options: {
    readonly scenario?: string;
    readonly state?: AgentdWorkspace["state"];
    readonly engine?: boolean;
  }) =>
    Effect.gen(function* () {
      const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "agentd-machine-"));
      // The in-repo test relay stands in for the Console: device sign-in, host registration, sign-out.
      const consoleRelay = yield* Effect.acquireRelease(
        Effect.promise(() => startTestRelay()),
        (relay) => Effect.promise(() => relay.close()),
      );
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => NodeFS.rmSync(home, { recursive: true, force: true })),
      );
      NodeFS.writeFileSync(NodePath.join(home, "workspace"), FAKE_MACHINE_ENGINE);
      if (options.scenario !== undefined)
        NodeFS.writeFileSync(NodePath.join(home, "scenario"), options.scenario);
      const missing = new AgentdNotFoundError({ message: "LibraOS Engine was not found on PATH." });
      const bridge = {
        binary: options.engine === false ? Effect.fail(missing) : Effect.succeed(process.execPath),
        workspaces: () =>
          options.engine === false
            ? Effect.fail(missing)
            : Effect.succeed({
                state: "listed",
                workspaces: [workspace(options.state ?? "running")],
              }),
      };
      const secrets = new Map<string, Uint8Array>();
      const secretStore = ServerSecretStore.ServerSecretStore.of({
        get: (name) => Effect.sync(() => Option.fromUndefinedOr(secrets.get(name))),
        set: (name, value) => Effect.sync(() => void secrets.set(name, value)),
        remove: (name) => Effect.sync(() => void secrets.delete(name)),
        create: (name, value) => Effect.sync(() => void secrets.set(name, value)),
        getOrCreateRandom: () => Effect.die("unused"),
      });
      const context = yield* Layer.build(
        layerWithRelease(RELEASE).pipe(Layer.provide(ProcessRunner.layer)),
      ).pipe(
        Effect.provideService(AgentdBridge, bridge as never),
        Effect.provideService(HostProcess.HomeDirectory, home),
        Effect.provideService(HostProcess.Environment, {
          LIBRAOS_DEV_CONSOLE_ORIGIN: consoleRelay.url,
        }),
        Effect.provideService(ServerSecretStore.ServerSecretStore, secretStore),
        Effect.provide(Layer.mergeAll(FetchHttpClient.layer, NodeServices.layer)),
      );
      const service = Context.get(context, AgentdWorkspaceSessions);
      const calls = () => {
        const file = NodePath.join(home, "calls");
        return NodeFS.existsSync(file)
          ? NodeFS.readFileSync(file, "utf8")
              .trim()
              .split("\n")
              .map((line) => JSON.parse(line) as Record<string, unknown>)
          : [];
      };
      return {
        run: (action: AgentdWorkspaceMachineInput["action"], local = true) =>
          service.machine({ name: "dev", action }, local),
        calls,
        consoleRelay,
        secrets,
      };
    });

  /** Connect, approve at once, and finish: what the desktop app does around the browser. */
  const connectApproved = (
    run: (action: AgentdWorkspaceMachineInput["action"]) => Effect.Effect<AgentdWorkspaceMachine>,
  ) =>
    Effect.gen(function* () {
      const started = yield* run("connect");
      expect(started).toMatchObject({ kind: "signIn", name: "dev", userCode: TEST_USER_CODE });
      // The test Console answers each poll at once; its interval is one second.
      const finishing = yield* run("await").pipe(Effect.forkChild);
      yield* TestClock.adjust("2 seconds");
      return yield* Fiber.join(finishing);
    });

  it.effect(
    "signs the workspace in, registers it with its own keys, hands in only its host token on stdin, and pairs through the relay",
    () =>
      Effect.gen(function* () {
        const { run, calls, consoleRelay, secrets } = yield* machines({});
        const logged = vi.spyOn(console, "log");
        const connected = yield* connectApproved(run);
        logged.mockRestore();
        expect(connected).toMatchObject({
          kind: "connected",
          name: "dev",
          environmentId: "env-ws",
        });
        // The link leads to the registered host through the Console's relay.
        const link = connected.kind === "connected" ? new URL(connected.pairingUrl) : null;
        expect(link?.hostname).toBe(`${TEST_HOST_ID}.relay.invalid`);
        // The Console got the workspace's own keys, never this computer's.
        expect(consoleRelay.registrations.map((body) => JSON.parse(body))).toEqual([
          {
            device_name: "Workspace dev",
            host_key: "HOSTKEY",
            environment_id: "env-ws",
            environment_key: "PEM",
          },
        ]);
        const all = calls();
        expect(all.map((call) => call.sub)).toEqual(["exec", "exec", "exec", "exec"]);
        const [launch, identity, adopt, pairing] = all;
        const script = String(launch?.stdin);
        expect(script).toContain(PIN);
        expect(script).toContain("T3_ARCHIVE_VERSION='0.7.2'");
        expect(script).toContain('AGENTD_BIN="$INSIDE_ENGINE"');
        expect(String(identity?.stdin)).toContain("relay workspace identity");
        // The token's script runs in a plain sh: no login profile runs before it.
        expect(adopt?.rest).toEqual(["--", "sh", "-s"]);
        expect(String(pairing?.stdin)).toContain("relay workspace pair");
        // No forward: the workspace is reached through the relay alone.
        expect(all.some((call) => call.sub === "forward")).toBe(false);
        // The host token goes in on stdin only; no sign-in token or refresh token goes in at all.
        expect(String(adopt?.stdin)).toContain(TEST_HOST_TOKEN);
        for (const call of all) {
          expect(JSON.stringify(call.rest)).not.toContain(TEST_HOST_TOKEN);
          for (const token of [TEST_SIGN_IN_TOKEN, TEST_REFRESH_TOKEN])
            expect(JSON.stringify(call)).not.toContain(token);
        }
        // Not in an answer, not logged.
        expect(JSON.stringify(connected)).not.toContain(TEST_HOST_TOKEN);
        expect(JSON.stringify(logged.mock.calls)).not.toContain(TEST_HOST_TOKEN);
        // This computer keeps the workspace's refresh token, to revoke the host later.
        const kept = new TextDecoder().decode(secrets.get("libraos-workspace-host-dev"));
        expect(JSON.parse(kept)).toMatchObject({
          hostId: TEST_HOST_ID,
          refreshToken: TEST_REFRESH_TOKEN,
        });
        const status = yield* run("status", false);
        expect(status).toEqual({ kind: "status", name: "dev", environmentId: "env-ws" });
        expect(JSON.stringify(status)).not.toContain(TEST_REFRESH_TOKEN);
        // Connecting again pairs through the registered relay with no second sign-in.
        expect(yield* run("connect")).toMatchObject({ kind: "connected" });
        expect(consoleRelay.registrations).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "disconnecting signs the workspace out, which revokes its host, and stops the server",
    () =>
      Effect.gen(function* () {
        const { run, calls, consoleRelay, secrets } = yield* machines({});
        expect((yield* connectApproved(run)).kind).toBe("connected");
        expect(yield* run("disconnect")).toEqual({
          kind: "disconnected",
          name: "dev",
          environmentId: "env-ws",
        });
        expect(consoleRelay.signOuts()).toBe(1);
        expect(consoleRelay.hostRevoked()).toBe(true);
        expect(secrets.has("libraos-workspace-host-dev")).toBe(false);
        const after = calls();
        expect(String(after.at(-2)?.stdin)).toContain("relay workspace forget");
        expect(String(after.at(-1)?.stdin)).toContain('{"stopped":true}');
        expect(yield* run("status")).toEqual({ kind: "status", name: "dev", environmentId: null });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the way to revoke while LibraOS can't be reached, and revokes on the next try",
    () =>
      Effect.gen(function* () {
        const { run, consoleRelay, secrets } = yield* machines({});
        expect((yield* connectApproved(run)).kind).toBe("connected");
        // The Console is down: the sign-in can't be signed out, so nothing is forgotten here.
        const fetchSpy = vi
          .spyOn(globalThis, "fetch")
          .mockRejectedValue(new TypeError("fetch failed"));
        const failed = yield* run("disconnect");
        fetchSpy.mockRestore();
        expect(failed.kind === "error" && failed.error.code).toBe("unreachable");
        expect(secrets.has("libraos-workspace-host-dev")).toBe(true);
        expect(yield* run("status")).toEqual({
          kind: "status",
          name: "dev",
          environmentId: "env-ws",
        });
        expect(consoleRelay.hostRevoked()).toBe(false);
        // Back online, Disconnect again revokes it.
        expect((yield* run("disconnect")).kind).toBe("disconnected");
        expect(consoleRelay.hostRevoked()).toBe(true);
        expect(secrets.has("libraos-workspace-host-dev")).toBe(false);
      }).pipe(Effect.scoped),
  );

  it.effect("revokes the host at once when the workspace couldn't keep it", () =>
    Effect.gen(function* () {
      const { run, consoleRelay, secrets } = yield* machines({ scenario: "adopt_fails" });
      const answer = yield* connectApproved(run);
      expect(answer.kind === "error" && answer.error.message).toContain(
        "couldn’t turn on remote access",
      );
      // The workspace printed the token it was handed; the answer never carries it.
      expect(answer.kind === "error" && answer.error.message).toContain("[redacted]");
      expect(JSON.stringify(answer)).not.toContain(TEST_HOST_TOKEN);
      expect(consoleRelay.hostRevoked()).toBe(true);
      expect(secrets.size).toBe(0);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "refuses a workspace that reports a computer already on the account, and signs its sign-in out",
    () =>
      Effect.gen(function* () {
        const { run, calls, consoleRelay, secrets } = yield* machines({});
        // This computer's own environment, which the Console would replace by id.
        consoleRelay.addEnvironment("env-ws");
        const answer = yield* connectApproved(run);
        expect(answer.kind === "error" && answer.error.message).toContain(
          "names a computer already on your LibraOS account",
        );
        expect(consoleRelay.registrations).toEqual([]);
        expect(consoleRelay.signOuts()).toBe(1);
        expect(secrets.has("libraos-workspace-host-dev")).toBe(false);
        expect(calls().some((call) => String(call.stdin).includes("relay workspace adopt"))).toBe(
          false,
        );
      }).pipe(Effect.scoped),
  );

  it.effect("refuses a sign-in approved by another account than this computer's", () =>
    Effect.gen(function* () {
      const { run, consoleRelay, secrets } = yield* machines({});
      secrets.set(
        ACCOUNT_SECRET_NAME,
        new TextEncoder().encode(
          JSON.stringify({ keyId: "k", email: "owner@example.test", workspace: "" }),
        ),
      );
      const answer = yield* connectApproved(run);
      expect(answer.kind === "error" && answer.error.message).toContain("owner@example.test");
      expect(consoleRelay.registrations).toEqual([]);
      expect(consoleRelay.signOuts()).toBe(1);
    }).pipe(Effect.scoped),
  );

  it.effect("hands nothing in when LibraOS answers a registration that isn't a host token", () =>
    Effect.gen(function* () {
      const { run, calls, consoleRelay, secrets } = yield* machines({});
      // A reply that reflects the sign-in's own token as the host's.
      consoleRelay.answerRegistration({ host_id: TEST_HOST_ID, host_token: TEST_SIGN_IN_TOKEN });
      const answer = yield* connectApproved(run);
      expect(answer.kind === "error" && answer.error.message).toContain("unreadable");
      expect(JSON.stringify(answer)).not.toContain(TEST_SIGN_IN_TOKEN);
      expect(JSON.stringify(calls())).not.toContain(TEST_SIGN_IN_TOKEN);
      expect(consoleRelay.hostRevoked()).toBe(true);
      expect(secrets.has("libraos-workspace-host-dev")).toBe(false);
    }).pipe(Effect.scoped),
  );

  it.effect("refuses a pairing link for another host than the one registered", () =>
    Effect.gen(function* () {
      const { run } = yield* machines({ scenario: "other_host" });
      const answer = yield* connectApproved(run);
      expect(answer.kind === "error" && answer.error.message).toContain(
        "pairing link for another computer",
      );
    }).pipe(Effect.scoped),
  );

  it.effect("keeps the way to revoke while LibraOS answers a sign-out it didn't do", () =>
    Effect.gen(function* () {
      const { run, consoleRelay, secrets } = yield* machines({});
      expect((yield* connectApproved(run)).kind).toBe("connected");
      consoleRelay.ignoreSignOuts(true);
      const failed = yield* run("disconnect");
      expect(failed.kind === "error" && failed.error.code).toBe("unreachable");
      expect(consoleRelay.hostRevoked()).toBe(false);
      expect(secrets.has("libraos-workspace-host-dev")).toBe(true);
      consoleRelay.ignoreSignOuts(false);
      expect((yield* run("disconnect")).kind).toBe("disconnected");
      expect(consoleRelay.hostRevoked()).toBe(true);
    }).pipe(Effect.scoped),
  );

  it.effect("a sign-in approved after Disconnect registers nothing and is signed out", () =>
    Effect.gen(function* () {
      const { run, consoleRelay, secrets } = yield* machines({});
      expect((yield* run("connect")).kind).toBe("signIn");
      const finishing = yield* run("await").pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      expect((yield* run("disconnect")).kind).toBe("disconnected");
      yield* TestClock.adjust("2 seconds");
      const answer = yield* Fiber.join(finishing);
      expect(answer.kind === "error" && answer.error.message).toContain("was disconnected");
      expect(consoleRelay.registrations).toEqual([]);
      expect(consoleRelay.signOuts()).toBe(1);
      expect(secrets.has("libraos-workspace-host-dev")).toBe(false);
    }).pipe(Effect.scoped),
  );

  it.effect("signs a workspace in only from the desktop app on the Engine's computer", () =>
    Effect.gen(function* () {
      const { run, calls } = yield* machines({});
      for (const action of ["connect", "await"] as const) {
        const answer = yield* run(action, false);
        expect(answer.kind === "error" && answer.error.message).toContain(
          "from the LibraOS Next app on the computer that runs LibraOS Engine",
        );
      }
      expect(calls()).toEqual([]);
      expect((yield* run("status", false)).kind).toBe("status");
    }).pipe(Effect.scoped),
  );

  it.effect("says to install Engine when it is missing", () =>
    Effect.gen(function* () {
      const { run } = yield* machines({ engine: false });
      const answer = yield* run("connect");
      expect(answer.kind === "error" && answer.error.code).toBe("engine_missing");
      expect(answer.kind === "error" && answer.error.message).toContain("Install LibraOS Engine");
    }).pipe(Effect.scoped),
  );

  it.effect("says to wake a workspace that isn't running, before running anything in it", () =>
    Effect.gen(function* () {
      const saved = yield* machines({ state: "saved" });
      const answer = yield* saved.run("connect");
      expect(answer).toEqual({
        kind: "error",
        error: {
          code: "not_running",
          message: "Workspace dev is saved, not running. Wake it, then connect again.",
        },
      });
      expect(saved.calls()).toEqual([]);
      // Saved between the list and the command: Engine's own refusal says the same.
      const raced = yield* machines({ scenario: "not_running" });
      const refused = yield* raced.run("connect");
      expect(refused.kind === "error" && refused.error.code).toBe("not_running");
    }).pipe(Effect.scoped),
  );

  it.effect("refuses an archive that isn't the pinned one, and signs nothing in", () =>
    Effect.gen(function* () {
      const { run, calls, consoleRelay } = yield* machines({ scenario: "mismatch" });
      const answer = yield* run("connect");
      expect(answer.kind === "error" && answer.error.code).toBe("archive_mismatch");
      expect(answer.kind === "error" && answer.error.message).toContain("Update LibraOS Next");
      expect(calls().map((call) => call.sub)).toEqual(["exec"]);
      expect(consoleRelay.requests).toEqual([]);
    }).pipe(Effect.scoped),
  );
});
