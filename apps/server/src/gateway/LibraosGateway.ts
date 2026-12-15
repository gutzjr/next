import {
  AuthSessionId,
  LIBRAOS_DEVICE_CLIENT_ID,
  LIBRAOS_JOB_API_URL,
  libraosGatewayOrigin,
  LibraosGatewayError,
  type LibraosGatewayAgentdSetup,
  type LibraosGatewayCheckout,
  type LibraosGatewayCredits,
  type LibraosGatewayModel,
  type LibraosGatewayPlans,
  type LibraosCloudRouteSetting,
  type LibraosPlanOverageResult,
  type LibraosPlanResetUseResult,
  type LibraosPlanResets,
  type LibraosTeamUsage,
  type LibraosGatewaySignIn,
  type LibraosGatewaySignInPurpose,
  type LibraosGatewayStatus,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Signature from "effect/crypto/Signature";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";

import { AgentdBridge } from "../agentd/AgentdBridge.ts";
import {
  GatewayMcpService,
  LIBRAOS_GATEWAY_MCP_ID,
  libraosGatewayMcpTarget,
} from "../agentd/GatewayMcp.ts";
import { EnvironmentAuth } from "../auth/EnvironmentAuth.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import { getOrCreateEnvironmentKeyPairFromSecretStore } from "../cloud/environmentKeys.ts";
import * as ServerConfig from "../config.ts";
import {
  ensureNoOtherRelay,
  ensureRemoteClientsAllowed,
  forgetLibraosRelay,
  type LibraosRelayError,
  relayTurnedOff,
  turnOnLibraosRelay,
} from "../agentd/relay/libraosRelay.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ProcessRunner from "../processRunner.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import { applyDevLibraosOrigins } from "./consoleOrigin.ts";
import {
  readCheckoutAnswer,
  readCloudRouteAnswer,
  readCreditsAnswer,
  readPlanOverageAnswer,
  readPlanResetUseAnswer,
  readPlanResetsAnswer,
  readTeamUsageAnswer,
  readPlansAnswer,
  type UsageRefusal,
} from "./gatewayCredits.ts";
import { askGatewayModels } from "./gatewayKeyModels.ts";
import {
  GATEWAY_INSTANCE_IDS,
  GATEWAY_KEY_SECRET,
  gatewayProviderInstances,
  LIBRAOS_PI_TARGET,
  opencodeOwnGatewayKey,
  readGatewayKey,
  withGatewayModels,
  withShortGatewayNames,
} from "./gatewaySetup.ts";
import {
  backfillPiOnce,
  choosePiFirstRunDefault,
  clearPiDefault,
  hadPiGatewayAgent,
  piGatewayAgentDir,
  removePiGatewayAgentDir,
  writePiGatewayAgentDir,
} from "./piGatewayAgent.ts";
import {
  ACCOUNT_SECRET_NAME,
  cloudRefusal,
  DEVICE_GRANT_TYPE,
  gatewayKeyName,
  parseCloudKey,
  parseDeviceCode,
  parseGatewayKey,
  parseStoredAccount,
  readTokenAnswer,
  sameJobApi,
  serializeStoredAccount,
  SLOW_DOWN_SECONDS,
  type DeviceCode,
  type StoredAccount,
} from "./deviceSignIn.ts";

export class LibraosGateway extends Context.Service<
  LibraosGateway,
  {
    readonly status: Effect.Effect<LibraosGatewayStatus, LibraosGatewayError>;
    /** Checks the key with the Gateway, keeps it, gives it to agentd and adds the Gateway agents. */
    readonly connect: (key: string) => Effect.Effect<LibraosGatewayStatus, LibraosGatewayError>;
    /** Removes the key, its agentd key file and the Gateway agents, here only. */
    readonly disconnect: Effect.Effect<LibraosGatewayStatus, LibraosGatewayError>;
    /** Changes whenever a key is connected, replaced or removed, so a cached read can tell. */
    readonly keyRevision: Effect.Effect<number>;
    /**
     * Asks the Gateway for the key's models again and gives the Gateway agents the new list; a
     * refused key leaves them none. An unreachable Gateway leaves the last list.
     */
    readonly refreshModels: Effect.Effect<void>;
    /** Gives a key connected before the Gateway had a Pi agent that agent, once; runs at start. */
    readonly backfillPi: Effect.Effect<void>;
    /** Gives the Gateway agents still named as before 0.5.1 the shorter name, once; runs at start. */
    readonly shortenNames: Effect.Effect<void>;
    /**
     * Starts a LibraOS device sign-in for `purpose` (see LibraosGatewaySignIn): a Gateway key, its
     * revocation, a Cloud Workers key, or this computer's relay host. The token never leaves it.
     */
    readonly signInStart: (
      purpose: LibraosGatewaySignInPurpose,
    ) => Effect.Effect<LibraosGatewaySignIn, LibraosGatewayError>;
    /** Waits for the sign-in to end: the status after it, or why it ended (expiry, denial, Cancel). */
    readonly signInWait: Effect.Effect<LibraosGatewayStatus, LibraosGatewayError>;
    readonly signInCancel: Effect.Effect<LibraosGatewayStatus, LibraosGatewayError>;
    /** The connected key's balance from Console; null when none is connected or Console has none. */
    readonly credits: Effect.Effect<LibraosGatewayCredits | null, LibraosGatewayError>;
    /** Asks Console for a Stripe Checkout of `usd`; the person pays in their browser. */
    readonly checkout: (usd: number) => Effect.Effect<LibraosGatewayCheckout, LibraosGatewayError>;
    /** Console's plans for the connected key's account; null when none is connected or none sold. */
    readonly plans: Effect.Effect<LibraosGatewayPlans | null, LibraosGatewayError>;
    /** The account's "Run tasks on" in Console (PATCH /v1/account/settings); owners only. */
    readonly setCloudRoute: (
      setting: LibraosCloudRouteSetting,
    ) => Effect.Effect<{}, LibraosGatewayError>;
    /**
     * The account's "Use credits after the plan limit" in Console (PATCH /v1/account/settings);
     * owners only. `unsupported` from a Console that cannot change it from the app.
     */
    readonly setPlanOverage: (
      on: boolean,
    ) => Effect.Effect<LibraosPlanOverageResult, LibraosGatewayError>;
    /** Asks Console for a Stripe Checkout of a plan; the person subscribes in their browser. */
    readonly planCheckout: (
      plan: string,
    ) => Effect.Effect<LibraosGatewayCheckout, LibraosGatewayError>;
    /**
     * The account's usage limit resets (GET /v1/plan/resets); null when none is connected or
     * Console has no resets yet.
     */
    readonly planResets: Effect.Effect<LibraosPlanResets | null, LibraosGatewayError>;
    /** Each person's use of the Team plan, for its owner's key; null for anyone else's. */
    readonly teamUsage: Effect.Effect<LibraosTeamUsage | null, LibraosGatewayError>;
    /** Uses one reset (POST /v1/plan/resets/{id}/use); a refusal comes back as Console's code. */
    readonly usePlanReset: (
      id: string,
    ) => Effect.Effect<LibraosPlanResetUseResult, LibraosGatewayError>;
    /** Signals each time a connect replaces the stored key with a different one. */
    readonly subscribeKeyChanges: Effect.Effect<PubSub.Subscription<void>, never, Scope.Scope>;
  }
>()("t3/gateway/LibraosGateway") {}

const CLOUD_TIMEOUT = Duration.seconds(20);
const REVOKED_NOTICE = "The key was revoked in LibraOS.";
const REVOKE_IN_CONSOLE = "revoke it on Console's API keys page.";
const STILL_ACTIVE = `The key is still active in LibraOS: ${REVOKE_IN_CONSOLE}`;
const INIT_TIMEOUT = Duration.minutes(3);
const MODELS_RETRY = Duration.seconds(30);
const OUTPUT_LIMIT = 8 * 1024;

/** The Gateway answered that the key may not list models (revoked, deleted, not allowed). */
class KeyRefusedError extends Schema.TaggedError<KeyRefusedError>()("KeyRefusedError", {
  message: Schema.String,
}) {}

class SignInEnded extends Schema.TaggedError<SignInEnded>()("SignInEnded", {
  message: Schema.String,
}) {}

interface PendingSignIn {
  readonly info: LibraosGatewaySignIn;
  readonly done: Deferred.Deferred<LibraosGatewayStatus, LibraosGatewayError>;
  readonly fiber: Fiber.Fiber<unknown, unknown>;
}

class KeyFileError extends Schema.TaggedError<KeyFileError>()("KeyFileError", {
  detail: Schema.String,
}) {}

const fail = (message: string) => new LibraosGatewayError({ message });
const usageFailure = (read: UsageRefusal) =>
  new LibraosGatewayError({
    message: read.refusal,
    ...(read.missingScope ? { reason: "missing_scope" as const } : {}),
  });
const relayFailure = (error: LibraosRelayError) =>
  new LibraosGatewayError({
    message: error.message,
    ...(error.notAllowed ? { reason: "relay_not_allowed" as const } : {}),
  });
const causeText = (cause: Cause.Cause<unknown>) => {
  const error = Cause.squash(cause);
  return error instanceof Error ? error.message : String(error);
};
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export const make = Effect.fn("LibraosGateway.make")(function* () {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const settings = yield* ServerSettingsService;
  const bridge = yield* AgentdBridge;
  const runner = yield* ProcessRunner.ProcessRunner;
  const http = yield* HttpClient.HttpClient;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  // Optional so the gateway runs in tests without it; the server always provides it.
  const auth = yield* Effect.serviceOption(EnvironmentAuth);
  const platform = yield* HostProcess.Platform;
  const env = yield* HostProcess.Environment;
  const username = yield* HostProcess.Username;
  const hostname = yield* HostProcess.Hostname;
  const policy = yield* ManagedPolicy.ManagedPolicy;
  const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
  const signature = yield* Signature.Signature;
  const origins = yield* applyDevLibraosOrigins;
  const consoleOrigin = origins.console.origin;
  if (origins.console.override) {
    yield* Effect.logWarning(`LibraOS Console: this development run uses ${consoleOrigin}`);
  }
  if (origins.gateway.override) {
    yield* Effect.logWarning(
      `LibraOS Gateway: this development run uses ${origins.gateway.origin}`,
    );
  }
  const scope = yield* Scope.Scope;
  const pending = yield* Ref.make<PendingSignIn | null>(null);
  const notice = yield* Ref.make<string | null>(null);
  const lock = yield* Semaphore.make(1);
  const models = yield* Ref.make<ReadonlyArray<LibraosGatewayModel> | null>(null);
  // Why `models` is still unknown after the Gateway was asked; null before that or once it answers.
  const modelsUnavailable = yield* Ref.make<string | null>(null);
  const retrying = yield* Ref.make(false);
  const agentdSetup = yield* Ref.make<LibraosGatewayAgentdSetup | null>(null);
  const refusal = yield* Ref.make<string | null>(null);
  const keyChanges = yield* PubSub.unbounded<void>();
  yield* Effect.addFinalizer(() => PubSub.shutdown(keyChanges));
  const keyRevision = yield* Ref.make(0);
  const gatewayMcp = yield* Effect.serviceOption(GatewayMcpService);
  const probeMcp = (key: string) =>
    Option.isNone(gatewayMcp) ? Effect.void : gatewayMcp.value.probe(libraosGatewayMcpTarget(key));
  // agentd reads the key from this file, which only it and the app read.
  const keyFile = path.join(stateDir, "agentd", GATEWAY_KEY_SECRET);
  // Present while a signed-in key waits for the Gateway to name its models, across restarts too.
  const agentsPendingFile = path.join(stateDir, "agentd", "libraos-gateway-agents-pending");
  const piDir = piGatewayAgentDir(path, stateDir, GATEWAY_INSTANCE_IDS.pi);
  const withFiles = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
    );

  const storageFailure = (what: string) => (cause: unknown) =>
    Effect.logWarning(`LibraOS Gateway: failed to ${what}`, { cause }).pipe(
      Effect.andThen(Effect.fail(fail(`Could not ${what} on this host.`))),
    );

  const readKey = secrets
    .get(GATEWAY_KEY_SECRET)
    .pipe(
      Effect.map(Option.map((bytes) => textDecoder.decode(bytes).trim())),
      Effect.map(Option.filter((key) => key !== "")),
      Effect.catch(storageFailure("read the LibraOS Gateway key")),
    );

  const readAccount = secrets.get(ACCOUNT_SECRET_NAME).pipe(
    Effect.map((bytes) =>
      Option.isSome(bytes) ? parseStoredAccount(textDecoder.decode(bytes.value)) : null,
    ),
    Effect.catch(storageFailure("read the LibraOS account")),
  );

  // Cloud answers; the body is never logged, since a token answer carries the session token.
  const cloudCall = (request: HttpClientRequest.HttpClientRequest, bearer?: string) =>
    http
      .execute(bearer === undefined ? request : HttpClientRequest.bearerToken(request, bearer))
      .pipe(
        Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
        Effect.provideService(HttpClient.TracerPropagationEnabled, false),
        Effect.timeout(CLOUD_TIMEOUT),
        Effect.mapError(() =>
          fail(`Couldn't reach LibraOS at ${new URL(consoleOrigin).host}. Check your connection.`),
        ),
        Effect.flatMap((response) =>
          response.json.pipe(
            Effect.orElseSucceed((): unknown => undefined),
            Effect.map((body) => ({ status: response.status, body })),
          ),
        ),
      );

  const cloudForm = (route: string, params: Record<string, string>) =>
    HttpClientRequest.post(`${consoleOrigin}${route}`).pipe(
      HttpClientRequest.acceptJson,
      HttpClientRequest.bodyUrlParams(params),
    );

  const revokeInCloud = Effect.fn("LibraosGateway.revokeInCloud")(function* (
    token: string,
    keyId: string,
  ) {
    const request = HttpClientRequest.make("DELETE")(
      `${consoleOrigin}/v1/gateway-keys/${encodeURIComponent(keyId)}`,
    ).pipe(HttpClientRequest.acceptJson);
    const answer = yield* cloudCall(request, token);
    if (answer.status < 200 || answer.status >= 300) {
      return yield* fail(cloudRefusal(answer.status, answer.body, "revoke the key"));
    }
  });

  // Where a cloud key from Console may go: LibraOS's own Job API, on an agentd that installs keys
  // and holds none. A key the person installed, or one for another Job API, is never replaced; one
  // the Job API rejects (keyRejected) counts as none, since nothing runs on it.
  const cloudKeyDestination = Effect.gen(function* () {
    // Its keys would be sent to LibraOS's own Job API, which does not know them.
    if (origins.console.override) {
      return yield* fail(
        "A development Console's Cloud Workers keys are not for LibraOS's Job API.",
      );
    }
    const setup = yield* bridge
      .cloudSetup({ cwd: null, includeBalance: true })
      .pipe(Effect.mapError((error) => fail(error.message)));
    if (setup.unreachable === true) {
      return yield* fail("LibraOS Engine didn't answer. Try again.");
    }
    // Update only for an Engine older than Cloud Workers or `cloud setup`: newer ones have both.
    // The desktop app's own Engine is that old only in an app that old, so the app is updated.
    if (!setup.supported || setup.setupNeedsUpgrade === true) {
      return yield* fail("This LibraOS Engine can't set up Cloud Workers. Update LibraOS Engine.");
    }
    if (setup.canConfigure === false) {
      return yield* fail(
        "This app's LibraOS Engine can't set up Cloud Workers. Update LibraOS Next.",
      );
    }
    if (setup.canConfigure !== true) {
      return yield* fail(
        "LibraOS Engine didn't offer Cloud Workers setup to this app. Run libraos-engine cloud setup in a terminal instead.",
      );
    }
    // No address is no answer, not another Job API: none gets a key either way.
    const url = setup.setupUrl;
    if (url == null) {
      return yield* fail("LibraOS Engine didn't say where it sends the key. Try again.");
    }
    if (!sameJobApi(url, LIBRAOS_JOB_API_URL)) {
      return yield* fail(
        "LibraOS Engine is set up for another Job API. Get its account key from whoever runs it.",
      );
    }
    if (setup.problem !== "setup") {
      return yield* fail("Cloud Workers already have an account key on this machine.");
    }
    return url;
  });

  const revokeCloudKey = (token: string, keyId: string) =>
    cloudCall(
      HttpClientRequest.make("DELETE")(
        `${consoleOrigin}/v1/cloud-keys/${encodeURIComponent(keyId)}`,
      ).pipe(HttpClientRequest.acceptJson),
      token,
    ).pipe(Effect.ignore);

  // Console makes this device's Cloud Workers key and agentd installs it from stdin: the key is
  // kept nowhere here. One that could not be installed is revoked again.
  const turnOnCloudWorkers = Effect.fn("LibraosGateway.turnOnCloudWorkers")(function* (
    token: string,
  ) {
    const url = yield* cloudKeyDestination;
    const request = HttpClientRequest.post(`${consoleOrigin}/v1/cloud-keys`).pipe(
      HttpClientRequest.acceptJson,
      HttpClientRequest.bodyJsonUnsafe({ device_name: hostname }),
    );
    const answer = yield* cloudCall(request, token);
    // 404: a Console from before it made cloud keys; 501: one with Cloud Workers off.
    if (answer.status === 404 || answer.status === 501) {
      return yield* fail(
        "LibraOS can't make a Cloud Workers key for this device yet. Create one in LibraOS Console and paste it.",
      );
    }
    if (answer.status < 200 || answer.status >= 300) {
      return yield* fail(cloudRefusal(answer.status, answer.body, "create a Cloud Workers key"));
    }
    const created = parseCloudKey(answer.body);
    if (created === null) {
      return yield* fail("LibraOS answered with an unreadable Cloud Workers key.");
    }
    yield* Effect.gen(function* () {
      if (!sameJobApi(created.url, url)) {
        return yield* fail("LibraOS made the key for another Job API than LibraOS Engine uses.");
      }
      yield* bridge.cloudConfigure({ key: created.key, url });
    }).pipe(
      Effect.catchCause((cause) =>
        revokeCloudKey(token, created.id).pipe(
          Effect.andThen(Effect.fail(fail(causeText(cause).split(created.key).join("[redacted]")))),
        ),
      ),
    );
  });

  const askKeyModels = (key: string) =>
    askGatewayModels(key).pipe(Effect.provideService(HttpClient.HttpClient, http));

  const listModels = Effect.fn("LibraosGateway.listModels")(function* (key: string) {
    const answer = yield* askKeyModels(key);
    if (answer.kind === "refused") return yield* new KeyRefusedError({ message: answer.message });
    if (answer.kind === "unavailable") return yield* fail(answer.message);
    return answer.models;
  });

  // A new file has inherited entries only, so dropping inheritance and granting the person leaves
  // the person alone. Windows ignores the creation mode, hence the ACL before the key goes in.
  const restrictToUser = Effect.fn("LibraosGateway.restrictToUser")(function* (file: string) {
    if (platform !== "win32") return yield* fs.chmod(file, 0o600);
    const user = username ?? env.USERNAME;
    if (!user) return yield* new KeyFileError({ detail: "no user name for its ACL" });
    const result = yield* runner.run({
      command: "icacls",
      args: [file, "/inheritance:r", "/grant:r", `${user}:F`],
      timeout: Duration.seconds(30),
    });
    if (result.code !== 0) {
      return yield* new KeyFileError({ detail: (result.stderr || result.stdout).trim() });
    }
  });

  const writeKeyFile = Effect.fn("LibraosGateway.writeKeyFile")(
    function* (key: string) {
      yield* fs.makeDirectory(path.dirname(keyFile), { recursive: true });
      yield* fs.remove(keyFile, { force: true });
      yield* fs.writeFile(keyFile, new Uint8Array(), { mode: 0o600, flag: "wx" });
      yield* restrictToUser(keyFile);
      yield* fs.writeFile(keyFile, textEncoder.encode(`${key}\n`), { mode: 0o600 });
    },
    Effect.tapError(() => fs.remove(keyFile, { force: true }).pipe(Effect.ignore)),
    Effect.catch(storageFailure("write LibraOS Engine's key file")),
  );

  // agentd writes [gateway], [dispatch] and its price list itself, and leaves a config that has
  // them alone; the app shows what it said either way.
  const runAgentdInit = Effect.gen(function* () {
    const command = yield* bridge.binary;
    const help = yield* runner
      .run({ command, args: ["init", "--help"], timeout: Duration.seconds(30), stdin: "" })
      .pipe(Effect.map((output) => ({ text: `${output.stdout}${output.stderr}` })));
    if (!help.text.includes("--model-key")) {
      return {
        ok: false,
        output:
          "This LibraOS Engine cannot take a model key (init --model-key). Update LibraOS Engine.",
      };
    }
    // Without it a development Gateway's key would be tried on LibraOS's own.
    if (origins.gateway.override && !help.text.includes("--model-base")) {
      return {
        ok: false,
        output:
          "This LibraOS Engine cannot take a Gateway address (init --model-base). Update LibraOS Engine.",
      };
    }
    const home = yield* HostProcess.HomeDirectory;
    const args = [
      "init",
      "--model-key",
      keyFile,
      ...(origins.gateway.override ? ["--model-base", libraosGatewayOrigin()] : []),
      ...(help.text.includes("--no-services") ? ["--no-services"] : []),
    ];
    const result = yield* runner
      .run({
        command,
        args,
        cwd: home,
        stdin: "",
        timeout: INIT_TIMEOUT,
        maxOutputBytes: 1024 * 1024,
        timeoutBehavior: "timedOutResult",
      })
      .pipe(
        Effect.map((output) => ({
          ok: !output.timedOut && output.code === 0,
          output: output.timedOut
            ? "libraos-engine init did not finish in time."
            : `${output.stdout}${output.stderr}`.trim().slice(-OUTPUT_LIMIT),
        })),
      );
    return result;
  }).pipe(
    Effect.catch((error) =>
      Effect.succeed({
        ok: false,
        output:
          "message" in error && error.message ? error.message : "LibraOS Engine could not be run.",
      }),
    ),
  );

  const status: LibraosGateway["Service"]["status"] = Effect.gen(function* () {
    const key = yield* readKey;
    const signIn = (yield* Ref.get(pending))?.info ?? null;
    const lastNotice = yield* Ref.get(notice);
    if (Option.isNone(key)) {
      return {
        connected: false,
        models: [],
        agentd: null,
        refusal: null,
        account: null,
        signIn,
        notice: lastNotice,
      };
    }
    let list = yield* Ref.get(models);
    const unavailable = yield* Ref.get(modelsUnavailable);
    // An unreachable Gateway is asked again on the next read rather than remembered as no models;
    // after a sign-in it did not answer, the retry asks instead, so a read never waits on it.
    if (list === null && unavailable === null) {
      list = yield* listModels(key.value).pipe(
        Effect.tap((fetched) => Ref.set(models, fetched)),
        Effect.orElseSucceed((): ReadonlyArray<LibraosGatewayModel> => []),
      );
    }
    const account = yield* readAccount;
    return {
      connected: true,
      models: list ?? [],
      modelsUnavailable: unavailable,
      agentd: yield* Ref.get(agentdSetup),
      refusal: yield* Ref.get(refusal),
      account: account === null ? null : { email: account.email, workspace: account.workspace },
      signIn,
      notice: lastNotice,
    };
  }).pipe(Effect.withSpan("LibraosGateway.status"));

  // The Gateway agents, for a key whose models are known.
  const addAgents = Effect.fn("LibraosGateway.addAgents")(function* (
    key: string,
    list: ReadonlyArray<LibraosGatewayModel>,
  ) {
    // Known before the agents are written, so a client the new agents wake reads them.
    yield* Ref.set(models, list);
    yield* Ref.set(modelsUnavailable, null);
    yield* Ref.set(refusal, null);
    // Before the instance, so its first probe already reads the Gateway's models.
    yield* withFiles(writePiGatewayAgentDir(piDir, LIBRAOS_PI_TARGET, list)).pipe(
      Effect.catch(storageFailure("write the Pi agent's model list")),
    );
    for (const { instanceId, instance } of gatewayProviderInstances(key, list, piDir)) {
      yield* settings
        .updateProviderInstance({ operation: "upsert", instanceId, instance })
        .pipe(Effect.catch(storageFailure("add the LibraOS Gateway agents")));
    }
    yield* withFiles(choosePiFirstRunDefault(settings, GATEWAY_INSTANCE_IDS.pi)).pipe(
      Effect.catch((cause) =>
        Effect.logWarning("LibraOS Gateway: could not make Pi the default agent", { cause }),
      ),
    );
    yield* fs.remove(agentsPendingFile, { force: true }).pipe(Effect.ignore);
  });

  // Asks for the models of a key whose agents wait for them; true once there is nothing to wait for.
  const fillInAgents = lock
    .withPermits(1)(
      Effect.gen(function* () {
        const key = yield* readKey;
        if (Option.isNone(key) || !(yield* fs.exists(agentsPendingFile))) return true;
        const answer = yield* askKeyModels(key.value);
        if (answer.kind === "unavailable") {
          yield* Ref.set(modelsUnavailable, answer.message);
          return false;
        }
        if (answer.kind === "refused") {
          // As a refresh shows it; the file stays, so allowing the key again adds the agents.
          yield* Ref.set(models, []);
          yield* Ref.set(modelsUnavailable, null);
          yield* Ref.set(refusal, answer.message);
          return true;
        }
        yield* addAgents(key.value, answer.models);
        yield* probeMcp(key.value);
        return true;
      }),
    )
    .pipe(
      Effect.catch((cause) =>
        Effect.logWarning("LibraOS Gateway: could not add the Gateway agents", { cause }).pipe(
          Effect.as(false),
        ),
      ),
    );

  // One retry at a time, in the service's scope, so no restart or second sign-in is needed.
  const retryFillIn = Effect.gen(function* () {
    if (yield* Ref.getAndSet(retrying, true)) return;
    yield* Effect.gen(function* () {
      while (true) {
        yield* Effect.sleep(MODELS_RETRY);
        if (yield* fillInAgents) return;
      }
    }).pipe(
      Effect.ensuring(Ref.set(retrying, false)),
      // A sign-in starts it from its uninterruptible end; closing the scope must still stop it.
      Effect.interruptible,
      Effect.forkIn(scope),
    );
  });

  const connectKey = (raw: string, account: StoredAccount | null) =>
    lock.withPermits(1)(
      Effect.gen(function* () {
        const parsed = readGatewayKey(raw);
        if ("problem" in parsed) return yield* fail(parsed.problem);
        const key = parsed.key;
        const answer = yield* askKeyModels(key);
        if (answer.kind === "refused") return yield* fail(answer.message);
        // A sign-in stands without the Gateway: its account, plan and workspaces are Console's.
        // A pasted key is the Gateway's alone, so it is still checked there first.
        if (answer.kind === "unavailable" && account === null) return yield* fail(answer.message);
        // Unreadable counts as replaced: a rebuild costs a restart, a missed one a 401 per turn.
        const replaced = yield* readKey.pipe(
          Effect.map((previous) => Option.isSome(previous) && previous.value !== key),
          Effect.orElseSucceed(() => true),
        );
        yield* secrets
          .set(GATEWAY_KEY_SECRET, textEncoder.encode(key))
          .pipe(Effect.catch(storageFailure("store the LibraOS Gateway key")));
        // Claude processes hold the key they launched with; the rest of connect may yet fail.
        if (replaced) yield* PubSub.publish(keyChanges, undefined);
        yield* Ref.update(keyRevision, (n) => n + 1);
        yield* writeKeyFile(key);
        if (answer.kind === "models") {
          yield* addAgents(key, answer.models);
        } else {
          // Unknown is not empty: no agent and no default until the Gateway names the models.
          yield* fs
            .makeDirectory(path.dirname(agentsPendingFile), { recursive: true })
            .pipe(
              Effect.andThen(fs.writeFileString(agentsPendingFile, "")),
              Effect.catch(storageFailure("remember the LibraOS Gateway agents to add")),
            );
          yield* Ref.set(models, null);
          yield* Ref.set(modelsUnavailable, answer.message);
          yield* Ref.set(refusal, null);
        }
        yield* (
          account === null
            ? secrets.remove(ACCOUNT_SECRET_NAME)
            : secrets.set(ACCOUNT_SECRET_NAME, textEncoder.encode(serializeStoredAccount(account)))
        ).pipe(Effect.catch(storageFailure("store the LibraOS account")));
        yield* Ref.set(notice, null);
        yield* Ref.set(agentdSetup, yield* runAgentdInit);
        yield* probeMcp(key);
        if (answer.kind === "unavailable") yield* retryFillIn;
        return yield* status;
      }),
    );

  const connect: LibraosGateway["Service"]["connect"] = (raw) =>
    connectKey(raw, null).pipe(Effect.withSpan("LibraosGateway.connect"));

  // Everything connect wrote: the Gateway agents, agentd's key file, the key and its account.
  const removeLocal = (lastNotice: string | null) =>
    lock.withPermits(1)(
      Effect.gen(function* () {
        const current = yield* settings.getSettings.pipe(
          Effect.catch(storageFailure("read settings")),
        );
        for (const instanceId of Object.values(GATEWAY_INSTANCE_IDS)) {
          if (!Object.hasOwn(current.providerInstances, instanceId)) continue;
          yield* settings
            .updateProviderInstance({ operation: "remove", instanceId })
            .pipe(Effect.catch(storageFailure("remove the LibraOS Gateway agents")));
        }
        yield* fs
          .remove(keyFile, { force: true })
          .pipe(Effect.catch(storageFailure("remove LibraOS Engine's key file")));
        yield* fs.remove(agentsPendingFile, { force: true }).pipe(Effect.ignore);
        yield* withFiles(removePiGatewayAgentDir(piDir)).pipe(
          Effect.catch(storageFailure("remove the Pi agent's directory")),
        );
        yield* clearPiDefault(settings, GATEWAY_INSTANCE_IDS.pi).pipe(
          Effect.catch(storageFailure("clear the default agent")),
        );
        yield* secrets
          .remove(GATEWAY_KEY_SECRET)
          .pipe(Effect.catch(storageFailure("remove the LibraOS Gateway key")));
        yield* Ref.update(keyRevision, (n) => n + 1);
        yield* secrets
          .remove(ACCOUNT_SECRET_NAME)
          .pipe(Effect.catch(storageFailure("remove the LibraOS account")));
        yield* Ref.set(models, null);
        yield* Ref.set(modelsUnavailable, null);
        yield* Ref.set(refusal, null);
        yield* Ref.set(agentdSetup, null);
        yield* Ref.set(notice, lastNotice);
        if (Option.isSome(gatewayMcp)) yield* gatewayMcp.value.forget(LIBRAOS_GATEWAY_MCP_ID);
        return yield* status;
      }),
    );

  // Patches the stored agents in the same write, so an agent removed or edited meanwhile stays so.
  const applyModels = Effect.fn("LibraosGateway.applyModels")(function* (
    key: string,
    list: ReadonlyArray<LibraosGatewayModel> | null,
  ) {
    const snapshot = yield* settings.getSettings;
    // opencode's list is in its config, so a key edited on that agent is asked for its own list.
    const ownKey = opencodeOwnGatewayKey(snapshot.providerInstances, key);
    const opencodeList =
      ownKey === undefined
        ? list
        : yield* askGatewayModels(ownKey).pipe(
            Effect.provideService(HttpClient.HttpClient, http),
            Effect.map((answer) =>
              answer.kind === "models" ? answer.models : answer.kind === "refused" ? [] : null,
            ),
          );
    const update = (current: typeof snapshot.providerInstances) =>
      withGatewayModels(current, list, opencodeList);
    if (list !== null && snapshot.providerInstances[GATEWAY_INSTANCE_IDS.pi] !== undefined) {
      yield* withFiles(writePiGatewayAgentDir(piDir, LIBRAOS_PI_TARGET, list));
    }
    if (update(snapshot.providerInstances) === snapshot.providerInstances) return;
    yield* settings.updateProviderInstances(update);
  });

  const refreshModels: LibraosGateway["Service"]["refreshModels"] = Effect.gen(function* () {
    // A sign-in the Gateway did not answer has no agents yet: they come with its first answer.
    if (!(yield* fillInAgents)) return yield* retryFillIn;
    yield* refreshAgents;
  }).pipe(Effect.withSpan("LibraosGateway.refreshModels"));

  const refreshAgents = lock
    .withPermits(1)(
      Effect.gen(function* () {
        const key = yield* readKey;
        if (Option.isNone(key)) return;
        const asked = yield* listModels(key.value).pipe(
          Effect.map((list) => ({ list, refused: null })),
          Effect.catchTags({
            KeyRefusedError: (error) => Effect.succeed({ list: [], refused: error.message }),
          }),
          Effect.tapError((cause) =>
            Effect.logWarning("LibraOS Gateway: could not refresh the key's models", { cause }),
          ),
          Effect.option,
        );
        if (Option.isSome(asked)) {
          yield* Ref.set(models, asked.value.list);
          yield* Ref.set(refusal, asked.value.refused);
        }
        yield* probeMcp(key.value);
        // Unreachable: the agents keep their last list, still limited to it.
        yield* applyModels(key.value, Option.isSome(asked) ? asked.value.list : null);
      }),
    )
    .pipe(
      Effect.catch((cause) =>
        Effect.logWarning("LibraOS Gateway: could not update the Gateway agents' models", {
          cause,
        }),
      ),
    );

  // After a refresh, which leaves the key's models; an unreachable Gateway leaves it for the next start.
  const backfillPi: LibraosGateway["Service"]["backfillPi"] = lock
    .withPermits(1)(
      withFiles(
        backfillPiOnce(
          stateDir,
          "libraos",
          Effect.gen(function* () {
            const key = yield* readKey;
            if (Option.isNone(key)) return true;
            const list = yield* Ref.get(models);
            if (list === null) return false;
            // A sign-in still waiting for its agents gets Pi with them.
            if (yield* fs.exists(agentsPendingFile)) return true;
            const current = yield* settings.getSettings;
            const present = current.providerInstances[GATEWAY_INSTANCE_IDS.pi] !== undefined;
            if (yield* hadPiGatewayAgent(present, piDir)) return true;
            yield* writePiGatewayAgentDir(piDir, LIBRAOS_PI_TARGET, list);
            for (const { instanceId, instance } of gatewayProviderInstances(
              key.value,
              list,
              piDir,
            )) {
              if (instanceId !== GATEWAY_INSTANCE_IDS.pi) continue;
              yield* settings.updateProviderInstance({ operation: "upsert", instanceId, instance });
            }
            yield* choosePiFirstRunDefault(settings, GATEWAY_INSTANCE_IDS.pi);
            return true;
          }),
        ),
      ),
    )
    .pipe(
      Effect.catch((cause) =>
        Effect.logWarning("LibraOS Gateway: could not add the Pi agent", { cause }),
      ),
      Effect.withSpan("LibraosGateway.backfillPi"),
    );

  // Once per state directory, so a person who later types the old name back keeps it.
  const shortenNames: LibraosGateway["Service"]["shortenNames"] = Effect.gen(function* () {
    const marker = path.join(stateDir, "pi-gateway", ".renamed-libraos");
    if (yield* fs.exists(marker)) return;
    const current = (yield* settings.getSettings).providerInstances;
    if (withShortGatewayNames(current) !== current) {
      yield* settings.updateProviderInstances(withShortGatewayNames);
    }
    yield* fs.makeDirectory(path.dirname(marker), { recursive: true, mode: 0o700 });
    yield* fs.writeFileString(marker, "");
  }).pipe(
    Effect.catch((cause) =>
      Effect.logWarning("LibraOS Gateway: could not shorten the agents' names", { cause }),
    ),
    Effect.withSpan("LibraosGateway.shortenNames"),
  );

  // Agents added by an older build listed the agent's whole catalog; a key changed in Console since the
  // last start shows without waiting for a manual refresh.
  yield* settings.ready.pipe(
    Effect.andThen(shortenNames),
    Effect.andThen(refreshModels),
    Effect.andThen(backfillPi),
    Effect.catch((cause) =>
      Effect.logWarning("LibraOS Gateway: startup refresh failed", { cause }),
    ),
    Effect.forkScoped,
  );

  const cancelPending = Effect.gen(function* () {
    const current = yield* Ref.get(pending);
    if (current !== null) yield* Fiber.interrupt(current.fiber);
  });

  // Signing out of LibraOS also ends remote access through it, and the sessions of the phones that
  // came in through the account; the person's off choice stays.
  const signOutLocal = (lastNotice: string | null) =>
    forgetLibraosRelay(stateDir).pipe(
      Effect.provideService(ServerSecretStore.ServerSecretStore, secrets),
      Effect.tap((sessionIds) =>
        Option.isNone(auth)
          ? Effect.void
          : Effect.forEach(
              sessionIds,
              (sessionId) =>
                auth.value.revokeSession(AuthSessionId.make(sessionId)).pipe(Effect.ignore),
              { discard: true },
            ),
      ),
      Effect.catch(storageFailure("remove the relay settings")),
      Effect.andThen(removeLocal(lastNotice)),
    );

  const disconnect: LibraosGateway["Service"]["disconnect"] = Effect.gen(function* () {
    yield* cancelPending;
    const account = yield* readAccount;
    return yield* signOutLocal(account === null ? null : STILL_ACTIVE);
  }).pipe(Effect.withSpan("LibraosGateway.disconnect"));

  // Polls at the interval Cloud gave, five seconds slower after each slow_down, until a token or
  // the code's expiry. A failed request is asked again; the expiry still ends it.
  const pollForToken = Effect.fn("LibraosGateway.pollForToken")(function* (
    code: DeviceCode,
    expiresAt: number,
  ) {
    let interval = code.intervalSeconds;
    while (true) {
      yield* Effect.sleep(Duration.seconds(interval));
      if ((yield* Clock.currentTimeMillis) >= expiresAt) {
        return yield* new SignInEnded({
          message: "The sign-in code expired before it was approved.",
        });
      }
      const answer = yield* cloudCall(
        cloudForm("/v1/device/token", {
          grant_type: DEVICE_GRANT_TYPE,
          device_code: code.deviceCode,
          client_id: LIBRAOS_DEVICE_CLIENT_ID,
        }),
      ).pipe(Effect.option);
      if (Option.isNone(answer)) continue;
      const read = readTokenAnswer(answer.value.status, answer.value.body);
      switch (read._tag) {
        case "Token":
          return read;
        case "Pending":
          continue;
        case "SlowDown":
          interval += SLOW_DOWN_SECONDS;
          continue;
        case "Ended":
          return yield* new SignInEnded({ message: read.message });
      }
    }
  });

  // The Console answers this computer's host token once; the relay host connects with it.
  const registerRelay = (token: string) =>
    Effect.all({
      environmentId: identity.getEnvironmentId,
      // The key the server signs agent-activity proofs with (EnvironmentSigningKey).
      keys: getOrCreateEnvironmentKeyPairFromSecretStore(secrets),
    }).pipe(
      Effect.mapError(() =>
        fail("This computer's key could not be read, so remote access stays off."),
      ),
      Effect.flatMap(({ environmentId, keys }) =>
        turnOnLibraosRelay({
          stateDir,
          consoleUrl: consoleOrigin,
          accessToken: token,
          deviceName: hostname,
          environmentId,
          environmentKey: keys.publicKey,
        }).pipe(Effect.mapError(relayFailure)),
      ),
      Effect.provideService(HttpClient.HttpClient, http),
      Effect.provideService(ServerSecretStore.ServerSecretStore, secrets),
      Effect.provideService(ManagedPolicy.ManagedPolicy, policy),
      Effect.provideService(Signature.Signature, signature),
    );

  // With the token: make a key and connect it, revoking it again if connecting fails, so a failed
  // sign-in leaves nothing behind here or in LibraOS.
  const connectWithToken = Effect.fn("LibraosGateway.connectWithToken")(function* (
    token: string,
    account: { readonly email: string; readonly workspace: string },
  ) {
    const name = gatewayKeyName(hostname);
    const request = HttpClientRequest.post(`${consoleOrigin}/v1/gateway-keys`).pipe(
      HttpClientRequest.acceptJson,
      HttpClientRequest.bodyJsonUnsafe({ name, device_name: hostname }),
    );
    const answer = yield* cloudCall(request, token);
    if (answer.status < 200 || answer.status >= 300) {
      return yield* fail(cloudRefusal(answer.status, answer.body, "create a Gateway key"));
    }
    const created = parseGatewayKey(answer.body);
    if (created === null) return yield* fail("LibraOS answered with an unreadable Gateway key.");
    const connected = yield* connectKey(created.key, { keyId: created.id, ...account }).pipe(
      Effect.tapError(() =>
        revokeInCloud(token, created.id).pipe(
          Effect.ignore,
          Effect.andThen(removeLocal(null).pipe(Effect.ignore)),
        ),
      ),
    );
    // The sign-in stands whatever this answers: without the key, Cloud Workers ask for one.
    yield* turnOnCloudWorkers(token).pipe(
      Effect.catchCause((cause) =>
        Effect.logInfo("LibraOS Gateway: sign-in did not set up Cloud Workers", {
          reason: causeText(cause),
        }),
      ),
    );
    // Signing in makes this computer reachable from the person's phones, unless they turned
    // remote access off here; the sign-in stands either way, and Settings shows why it is off.
    if (yield* relayTurnedOff(stateDir)) {
      yield* Effect.logInfo("LibraOS Gateway: remote access stays off, as chosen on this computer");
    } else {
      yield* registerRelay(token).pipe(
        Effect.catchCause((cause) =>
          Effect.logInfo("LibraOS Gateway: sign-in did not turn on remote access", {
            reason: causeText(cause),
          }),
        ),
      );
    }
    return connected;
  });

  const turnOnRelay = (token: string) => registerRelay(token).pipe(Effect.andThen(status));

  const revokeWithToken = Effect.fn("LibraosGateway.revokeWithToken")(function* (token: string) {
    const account = yield* readAccount;
    if (account === null) return yield* signOutLocal(null);
    const revoked = yield* revokeInCloud(token, account.keyId).pipe(
      Effect.as(REVOKED_NOTICE),
      Effect.catch((error) =>
        Effect.succeed(`${error.message} It was removed here; ${REVOKE_IN_CONSOLE}`),
      ),
    );
    return yield* signOutLocal(revoked);
  });

  const signInStart: LibraosGateway["Service"]["signInStart"] = Effect.fn(
    "LibraosGateway.signInStart",
  )(function* (purpose) {
    // A second Connect while one waits keeps its code: the browser page opened for it stays valid.
    const waiting = yield* Ref.get(pending);
    if (
      waiting !== null &&
      waiting.info.purpose === purpose &&
      waiting.info.expiresAt > (yield* Clock.currentTimeMillis)
    ) {
      return waiting.info;
    }
    yield* cancelPending;
    const connected = Option.isSome(yield* readKey);
    if (purpose === "connect" && connected) {
      return yield* fail("LibraOS Gateway is already connected. Disconnect it first.");
    }
    if (purpose === "revoke" && (!connected || (yield* readAccount) === null)) {
      return yield* fail("This key was not made by signing in, so there is nothing to revoke.");
    }
    if (purpose === "relay") {
      // Before the browser opens: nobody approves a code for a relay that would replace another.
      yield* ensureRemoteClientsAllowed.pipe(
        Effect.provideService(ManagedPolicy.ManagedPolicy, policy),
        Effect.mapError(relayFailure),
      );
      yield* ensureNoOtherRelay(stateDir).pipe(Effect.mapError(relayFailure));
    }
    if (purpose === "cloud") {
      if (!connected || (yield* readAccount) === null) {
        return yield* fail("Sign in to LibraOS first.");
      }
      // Before the browser opens: nobody approves a code for a key that would not be installed.
      yield* cloudKeyDestination;
    }
    yield* Ref.set(notice, null);
    const answer = yield* cloudCall(
      cloudForm("/v1/device/code", { client_id: LIBRAOS_DEVICE_CLIENT_ID }),
    );
    if (answer.status < 200 || answer.status >= 300) {
      return yield* fail(cloudRefusal(answer.status, answer.body, "start a sign-in"));
    }
    const code = parseDeviceCode(answer.body, consoleOrigin);
    if (code === null) return yield* fail("LibraOS answered with an unreadable sign-in code.");
    const expiresAt = (yield* Clock.currentTimeMillis) + code.expiresInSeconds * 1000;
    const info: LibraosGatewaySignIn = {
      purpose,
      userCode: code.userCode,
      verificationUri: code.verificationUri,
      verificationUriComplete: code.verificationUriComplete,
      expiresAt,
    };
    const done = yield* Deferred.make<LibraosGatewayStatus, LibraosGatewayError>();
    const cancelled =
      purpose === "connect"
        ? "Sign-in cancelled. Nothing was connected."
        : purpose === "cloud"
          ? "Cancelled. Cloud Workers were not set up."
          : purpose === "relay"
            ? "Cancelled. Remote access was not turned on."
            : "Cancelled. The key is still connected.";

    // The wait's answer is the status once this sign-in is no longer pending.
    const settle = (outcome: Effect.Effect<LibraosGatewayStatus, LibraosGatewayError>) =>
      outcome.pipe(
        Effect.map((after): LibraosGatewayStatus => ({ ...after, signIn: null })),
        Effect.exit,
        Effect.tap(() =>
          Ref.update(pending, (current) => (current?.done === done ? null : current)),
        ),
        Effect.flatMap((exit) => Deferred.done(done, exit)),
        // Past the token nothing is interrupted, so a Cancel never leaves a key half-connected.
        Effect.uninterruptible,
      );
    const afterToken = (token: string, account: { email: string; workspace: string }) =>
      settle(
        purpose === "connect"
          ? connectWithToken(token, account)
          : purpose === "cloud"
            ? turnOnCloudWorkers(token).pipe(Effect.andThen(status))
            : purpose === "relay"
              ? turnOnRelay(token)
              : revokeWithToken(token),
      );
    const ended = (message: string) =>
      settle(
        purpose !== "revoke"
          ? Effect.fail(fail(message))
          : // Revoking could not happen: still disconnect here, and say so.
            signOutLocal(
              `LibraOS did not revoke the key: ${message} It was removed here; ${REVOKE_IN_CONSOLE}`,
            ),
      );

    const flow = pollForToken(code, expiresAt).pipe(
      Effect.matchEffect({
        onSuccess: (read) => afterToken(read.token, read.account),
        onFailure: (error) => ended(error.message),
      }),
      Effect.onInterrupt(() => Deferred.fail(done, fail(cancelled))),
      Effect.ensuring(Ref.update(pending, (current) => (current?.done === done ? null : current))),
    );
    const fiber = yield* Effect.forkIn(flow, scope);
    yield* Ref.set(pending, { info, done, fiber });
    return info;
  });

  const signInWait: LibraosGateway["Service"]["signInWait"] = Effect.gen(function* () {
    const current = yield* Ref.get(pending);
    if (current === null) return yield* fail("No sign-in is waiting.");
    return yield* Deferred.await(current.done);
  }).pipe(Effect.withSpan("LibraosGateway.signInWait"));

  const signInCancel: LibraosGateway["Service"]["signInCancel"] = cancelPending.pipe(
    Effect.andThen(status),
    Effect.withSpan("LibraosGateway.signInCancel"),
  );

  // The balance is read on focus, so a key revoked while the app runs shows as refused then,
  // not at the next start: the Gateway's answer decides, as at startup.
  // A key only short of the `budget` scope still serves models: nothing to recheck.
  const recheckRefusedKey = (status: number, read: object) =>
    (status === 401 || status === 403) && !("missingScope" in read) ? refreshModels : Effect.void;

  const credits: LibraosGateway["Service"]["credits"] = Effect.gen(function* () {
    const key = yield* readKey;
    if (Option.isNone(key)) return null;
    const request = HttpClientRequest.get(`${consoleOrigin}/v1/credits`).pipe(
      HttpClientRequest.acceptJson,
    );
    const answer = yield* cloudCall(request, key.value);
    const read = readCreditsAnswer(answer.status, answer.body, consoleOrigin);
    yield* recheckRefusedKey(answer.status, read);
    if ("refusal" in read) return yield* usageFailure(read);
    return read.credits;
  }).pipe(Effect.withSpan("LibraosGateway.credits"));

  const checkout: LibraosGateway["Service"]["checkout"] = Effect.fn("LibraosGateway.checkout")(
    function* (usd) {
      const key = yield* readKey;
      if (Option.isNone(key)) return yield* fail("Connect the LibraOS Gateway to buy credits.");
      const request = HttpClientRequest.post(`${consoleOrigin}/v1/credits/checkout`).pipe(
        HttpClientRequest.acceptJson,
        HttpClientRequest.bodyJsonUnsafe({ usd }),
      );
      const answer = yield* cloudCall(request, key.value);
      const read = readCheckoutAnswer(answer.status, answer.body, consoleOrigin);
      if ("refusal" in read) return yield* fail(read.refusal);
      return read;
    },
  );

  const plans: LibraosGateway["Service"]["plans"] = Effect.gen(function* () {
    const key = yield* readKey;
    if (Option.isNone(key)) return null;
    const request = HttpClientRequest.get(`${consoleOrigin}/v1/plans`).pipe(
      HttpClientRequest.acceptJson,
    );
    const answer = yield* cloudCall(request, key.value);
    const read = readPlansAnswer(answer.status, answer.body, consoleOrigin);
    yield* recheckRefusedKey(answer.status, read);
    if ("refusal" in read) return yield* usageFailure(read);
    return read.plans;
  }).pipe(Effect.withSpan("LibraosGateway.plans"));

  const planCheckout: LibraosGateway["Service"]["planCheckout"] = Effect.fn(
    "LibraosGateway.planCheckout",
  )(function* (plan) {
    const key = yield* readKey;
    if (Option.isNone(key)) return yield* fail("Connect the LibraOS Gateway to choose a plan.");
    const request = HttpClientRequest.post(`${consoleOrigin}/v1/plans/checkout`).pipe(
      HttpClientRequest.acceptJson,
      HttpClientRequest.bodyJsonUnsafe({ plan }),
    );
    const answer = yield* cloudCall(request, key.value);
    const read = readCheckoutAnswer(answer.status, answer.body, consoleOrigin);
    if ("refusal" in read) return yield* fail(read.refusal);
    return read;
  });

  const setCloudRoute: LibraosGateway["Service"]["setCloudRoute"] = Effect.fn(
    "LibraosGateway.setCloudRoute",
  )(function* (setting) {
    const key = yield* readKey;
    if (Option.isNone(key)) return yield* fail("Sign in to LibraOS to change where tasks run.");
    const request = HttpClientRequest.patch(`${consoleOrigin}/v1/account/settings`).pipe(
      HttpClientRequest.acceptJson,
      HttpClientRequest.bodyJsonUnsafe({ cloud_route: setting }),
    );
    const answer = yield* cloudCall(request, key.value);
    const read = readCloudRouteAnswer(answer.status, answer.body);
    if (read.refusal !== undefined) return yield* fail(read.refusal);
    return {};
  });

  const setPlanOverage: LibraosGateway["Service"]["setPlanOverage"] = Effect.fn(
    "LibraosGateway.setPlanOverage",
  )(function* (on) {
    const key = yield* readKey;
    if (Option.isNone(key))
      return yield* fail("Sign in to LibraOS to use credits after the plan limit.");
    const request = HttpClientRequest.patch(`${consoleOrigin}/v1/account/settings`).pipe(
      HttpClientRequest.acceptJson,
      HttpClientRequest.bodyJsonUnsafe({ plan_overage: on }),
    );
    const answer = yield* cloudCall(request, key.value);
    const read = readPlanOverageAnswer(answer.status, answer.body, on);
    if ("refusal" in read) return yield* fail(read.refusal);
    return read;
  });

  const planResets: LibraosGateway["Service"]["planResets"] = Effect.gen(function* () {
    const key = yield* readKey;
    if (Option.isNone(key)) return null;
    const request = HttpClientRequest.get(`${consoleOrigin}/v1/plan/resets`).pipe(
      HttpClientRequest.acceptJson,
    );
    const answer = yield* cloudCall(request, key.value);
    const read = readPlanResetsAnswer(answer.status, answer.body);
    yield* recheckRefusedKey(answer.status, read);
    if ("refusal" in read) return yield* usageFailure(read);
    return read.resets;
  }).pipe(Effect.withSpan("LibraosGateway.planResets"));

  const teamUsage: LibraosGateway["Service"]["teamUsage"] = Effect.gen(function* () {
    const key = yield* readKey;
    if (Option.isNone(key)) return null;
    const request = HttpClientRequest.get(`${consoleOrigin}/v1/plan/members`).pipe(
      HttpClientRequest.acceptJson,
    );
    const answer = yield* cloudCall(request, key.value);
    const read = readTeamUsageAnswer(answer.status, answer.body);
    yield* recheckRefusedKey(answer.status, read);
    if ("refusal" in read) return yield* usageFailure(read);
    return read.team;
  }).pipe(Effect.withSpan("LibraosGateway.teamUsage"));

  const usePlanReset: LibraosGateway["Service"]["usePlanReset"] = Effect.fn(
    "LibraosGateway.usePlanReset",
  )(function* (id) {
    const key = yield* readKey;
    if (Option.isNone(key)) return yield* fail("Sign in to LibraOS to use a reset.");
    const request = HttpClientRequest.post(
      `${consoleOrigin}/v1/plan/resets/${encodeURIComponent(id)}/use`,
    ).pipe(HttpClientRequest.acceptJson);
    const answer = yield* cloudCall(request, key.value);
    const read = readPlanResetUseAnswer(answer.status, answer.body);
    if ("refusal" in read) return yield* fail(read.refusal);
    return read;
  });

  return LibraosGateway.of({
    status,
    connect,
    disconnect,
    keyRevision: Ref.get(keyRevision),
    refreshModels,
    backfillPi,
    shortenNames,
    signInStart,
    signInWait,
    signInCancel,
    credits,
    checkout,
    plans,
    planCheckout,
    setCloudRoute,
    setPlanOverage,
    planResets,
    teamUsage,
    usePlanReset,
    subscribeKeyChanges: PubSub.subscribe(keyChanges),
  });
});

export const layer = Layer.effect(LibraosGateway, make()).pipe(
  Layer.provide(FetchHttpClient.layer),
  Layer.provide(ServerEnvironment.layerIdentity),
);
