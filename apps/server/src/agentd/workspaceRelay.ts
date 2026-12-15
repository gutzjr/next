import { LIBRAOS_DEVICE_CLIENT_ID } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import {
  DEVICE_GRANT_TYPE,
  type DeviceCode,
  parseDeviceCode,
  readTokenAnswer,
  SLOW_DOWN_SECONDS,
} from "../gateway/deviceSignIn.ts";
import { registerLibraosHost } from "./relay/libraosRelay.ts";

// The Console ties a relay host to the device sign-in that registered it, and a second registration
// from one sign-in replaces the first: so each workspace gets a sign-in of its own (core#1941).
// This computer keeps its refresh token, never the workspace; signing it out revokes the host.

const CONSOLE_TIMEOUT = Duration.seconds(20);

export class WorkspaceRelayError extends Schema.TaggedError<WorkspaceRelayError>()(
  "WorkspaceRelayError",
  {
    message: Schema.String,
    /** The account's plan has no remote access. */
    notAllowed: Schema.optional(Schema.Boolean),
  },
) {}

const fail = (message: string) => Effect.fail(new WorkspaceRelayError({ message }));

/** What this computer keeps for a workspace it registered, in its own secret store. */
export const WorkspaceHostRecord = Schema.Struct({
  consoleUrl: Schema.String,
  hostId: Schema.String,
  environmentId: Schema.String,
  refreshToken: Schema.String,
});
export type WorkspaceHostRecord = typeof WorkspaceHostRecord.Type;

const recordName = (name: string) => `libraos-workspace-host-${name}`;
const decodeRecord = Schema.decodeUnknownOption(Schema.fromJsonString(WorkspaceHostRecord));
const encodeRecord = Schema.encodeSync(Schema.fromJsonString(WorkspaceHostRecord));

/** Fails when the secret store can't be read: that is not "no registration". */
export const readWorkspaceHost = Effect.fn("WorkspaceRelay.read")(function* (name: string) {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const raw = yield* secrets.get(recordName(name)).pipe(
    Effect.mapError(
      () =>
        new WorkspaceRelayError({
          message: "Could not read the workspace's sign-in on this computer.",
        }),
    ),
  );
  return Option.isNone(raw)
    ? null
    : Option.getOrNull(decodeRecord(new TextDecoder().decode(raw.value)));
});

export const writeWorkspaceHost = Effect.fn("WorkspaceRelay.write")(function* (
  name: string,
  record: WorkspaceHostRecord,
) {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  yield* secrets.set(recordName(name), new TextEncoder().encode(encodeRecord(record))).pipe(
    Effect.mapError(
      () =>
        new WorkspaceRelayError({
          message: "Could not keep the workspace's sign-in on this computer.",
        }),
    ),
  );
});

const removeWorkspaceHost = Effect.fn("WorkspaceRelay.remove")(function* (name: string) {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  yield* secrets.remove(recordName(name)).pipe(Effect.ignore);
});

const consoleCall = Effect.fn("WorkspaceRelay.consoleCall")(function* (
  request: HttpClientRequest.HttpClientRequest,
) {
  const http = yield* HttpClient.HttpClient;
  return yield* http.execute(request).pipe(
    // A bearer must not follow a redirect elsewhere.
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
    Effect.provideService(HttpClient.TracerPropagationEnabled, false),
    Effect.timeout(CONSOLE_TIMEOUT),
    Effect.flatMap((response) =>
      response.json.pipe(
        Effect.orElseSucceed((): unknown => undefined),
        Effect.map((body) => ({ status: response.status, body })),
      ),
    ),
    Effect.catch(() => fail("Couldn't reach LibraOS. Check your connection, then connect again.")),
  );
});

const form = (consoleUrl: string, route: string, params: Record<string, string>) =>
  HttpClientRequest.post(`${consoleUrl}${route}`).pipe(
    HttpClientRequest.acceptJson,
    HttpClientRequest.bodyUrlParams(params),
  );

/** The text with every given secret replaced, for a message that quotes LibraOS or the workspace. */
export const redact = (text: string, secrets: ReadonlyArray<string>) =>
  secrets.reduce(
    (out, secret) => (secret === "" ? out : out.replaceAll(secret, "[redacted]")),
    text,
  );

const refreshOf = (body: unknown) =>
  typeof body === "object" && body !== null && "refresh_token" in body
    ? String((body as { refresh_token: unknown }).refresh_token ?? "")
    : "";

/** Starts the workspace's own device sign-in; the person approves the code in a browser. */
export const startWorkspaceSignIn = Effect.fn("WorkspaceRelay.startSignIn")(function* (
  consoleUrl: string,
) {
  const answer = yield* consoleCall(
    form(consoleUrl, "/v1/device/code", { client_id: LIBRAOS_DEVICE_CLIENT_ID }),
  );
  const code =
    answer.status >= 200 && answer.status < 300 ? parseDeviceCode(answer.body, consoleUrl) : null;
  // The page the app opens for the approval is the Console's own, never one an answer names.
  const consoleOrigin = new URL(consoleUrl).origin;
  if (
    code === null ||
    new URL(code.verificationUri).origin !== consoleOrigin ||
    new URL(code.verificationUriComplete).origin !== consoleOrigin
  )
    return yield* fail("LibraOS didn't start a sign-in for the workspace. Connect again.");
  return { code, expiresAt: (yield* Clock.currentTimeMillis) + code.expiresInSeconds * 1000 };
});

/** Waits for the approval; the access token is used once, the refresh token kept here. */
export const awaitWorkspaceSignIn = Effect.fn("WorkspaceRelay.awaitSignIn")(function* (
  consoleUrl: string,
  code: DeviceCode,
  expiresAt: number,
) {
  let interval = code.intervalSeconds;
  while (true) {
    yield* Effect.sleep(Duration.seconds(interval));
    if ((yield* Clock.currentTimeMillis) >= expiresAt)
      return yield* fail("The sign-in code expired before it was approved. Connect again.");
    const answer = yield* consoleCall(
      form(consoleUrl, "/v1/device/token", {
        grant_type: DEVICE_GRANT_TYPE,
        device_code: code.deviceCode,
        client_id: LIBRAOS_DEVICE_CLIENT_ID,
      }),
    ).pipe(Effect.option);
    if (Option.isNone(answer)) continue;
    const read = readTokenAnswer(answer.value.status, answer.value.body);
    switch (read._tag) {
      case "Token":
        return {
          accessToken: read.token,
          refreshToken: refreshOf(answer.value.body),
          email: read.account.email,
        };
      case "Pending":
        continue;
      case "SlowDown":
        interval += SLOW_DOWN_SECONDS;
        continue;
      case "Ended":
        return yield* fail(redact(read.message, [code.deviceCode]));
    }
  }
});

/** Signs a sign-in out with its access token; true once LibraOS answered that it did. */
export const signOutWorkspaceSignIn = Effect.fn("WorkspaceRelay.signOut")(function* (
  consoleUrl: string,
  accessToken: string,
) {
  const out = yield* consoleCall(
    HttpClientRequest.post(`${consoleUrl}/v1/device/sign-out`).pipe(
      HttpClientRequest.bearerToken(accessToken),
    ),
  ).pipe(Effect.option);
  return Option.isSome(out) && out.value.status >= 200 && out.value.status < 300;
});

/**
 * The environment ids of the computers already on the sign-in's account, from the Console's own
 * list; null when it couldn't be read. A 401 answers "signed-out" (the sign-in no longer stands).
 */
export const accountEnvironmentIds = Effect.fn("WorkspaceRelay.accountEnvironments")(function* (
  consoleUrl: string,
  accessToken: string,
) {
  const answer = yield* consoleCall(
    HttpClientRequest.get(`${consoleUrl}/v1/environments`).pipe(
      HttpClientRequest.acceptJson,
      HttpClientRequest.bearerToken(accessToken),
    ),
  ).pipe(Effect.option);
  if (Option.isNone(answer)) return null;
  if (answer.value.status === 401) return "signed-out" as const;
  const { body, status } = answer.value;
  if (status < 200 || status >= 300 || typeof body !== "object" || body === null) return null;
  const environments = (body as { environments?: unknown }).environments;
  if (!Array.isArray(environments)) return null;
  return new Set(
    environments.flatMap((entry: unknown) =>
      typeof entry === "object" &&
      entry !== null &&
      typeof (entry as { environmentId?: unknown }).environmentId === "string"
        ? [(entry as { environmentId: string }).environmentId]
        : [],
    ),
  );
});

// The Console's host tokens carry this prefix (relayhosts.HostTokenPrefix); anything else, such as
// an account token reflected back, never goes into a workspace.
const HOST_TOKEN = /^lrh_[A-Za-z0-9_-]{16,256}$/;
const HOST_ID = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** Registers the workspace with its own public keys and answers the one host token for it. */
export const registerWorkspaceHost = Effect.fn("WorkspaceRelay.register")(function* (input: {
  readonly consoleUrl: string;
  readonly accessToken: string;
  readonly name: string;
  readonly identity: {
    readonly hostKey: string;
    readonly environmentId: string;
    readonly environmentKey: string;
  };
}) {
  const host = yield* registerLibraosHost({
    consoleUrl: input.consoleUrl,
    accessToken: input.accessToken,
    deviceName: `Workspace ${input.name}`,
    ...input.identity,
  }).pipe(
    Effect.mapError(
      (error) =>
        new WorkspaceRelayError({
          message: redact(error.message, [input.accessToken]),
          notAllowed: error.notAllowed,
        }),
    ),
  );
  if (
    !HOST_TOKEN.test(host.hostToken) ||
    host.hostToken === input.accessToken ||
    !HOST_ID.test(host.hostId)
  )
    return yield* fail("LibraOS answered with an unreadable relay registration.");
  return host;
});

/**
 * Signs the workspace's sign-in out, which revokes its host and every device paired with it.
 * `revoked`: LibraOS confirmed it. The record stays while LibraOS could not be reached, with the
 * refresh token the trade rotated to, so Disconnect can try again; it goes once LibraOS answered.
 */
export const revokeWorkspaceHost = Effect.fn("WorkspaceRelay.revoke")(function* (name: string) {
  const kept = yield* readWorkspaceHost(name).pipe(Effect.result);
  // Unreadable is not absent: nothing is dropped, and Disconnect says to try again.
  if (kept._tag === "Failure") return { revoked: false, retry: true, environmentId: null };
  const record = kept.success;
  if (record === null) return null;
  const outcome = yield* Effect.gen(function* () {
    if (record.refreshToken === "") return "refused" as const;
    const traded = yield* consoleCall(
      form(record.consoleUrl, "/v1/device/token", {
        grant_type: "refresh_token",
        refresh_token: record.refreshToken,
        client_id: LIBRAOS_DEVICE_CLIENT_ID,
      }),
    );
    const read = readTokenAnswer(traded.status, traded.body);
    // Refused: the sign-in is gone or the token expired; only My computers can revoke it now.
    if (read._tag !== "Token")
      return traded.status >= 500 ? ("unreachable" as const) : ("refused" as const);
    // Each trade uses the token up; keep the next one before anything else can fail.
    yield* writeWorkspaceHost(name, { ...record, refreshToken: refreshOf(traded.body) });
    if (!(yield* signOutWorkspaceSignIn(record.consoleUrl, read.token)))
      return "unreachable" as const;
    // A 204 alone isn't proof: the sign-in is out only once its token is refused. While it still
    // works, the record (with the rotated refresh token) stays for the next try.
    const after = yield* accountEnvironmentIds(record.consoleUrl, read.token);
    return after === "signed-out" ? ("revoked" as const) : ("unreachable" as const);
  }).pipe(Effect.orElseSucceed(() => "unreachable" as const));
  if (outcome !== "unreachable") yield* removeWorkspaceHost(name);
  return {
    revoked: outcome === "revoked",
    retry: outcome === "unreachable",
    environmentId: record.environmentId,
  };
});
