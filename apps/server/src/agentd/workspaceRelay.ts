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

export const readWorkspaceHost = Effect.fn("WorkspaceRelay.read")(function* (name: string) {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const raw = yield* secrets.get(recordName(name)).pipe(Effect.orElseSucceed(Option.none));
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
  if (code === null)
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
        return { accessToken: read.token, refreshToken: refreshOf(answer.value.body) };
      case "Pending":
        continue;
      case "SlowDown":
        interval += SLOW_DOWN_SECONDS;
        continue;
      case "Ended":
        return yield* fail(read.message);
    }
  }
});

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
  return yield* registerLibraosHost({
    consoleUrl: input.consoleUrl,
    accessToken: input.accessToken,
    deviceName: `Workspace ${input.name}`,
    ...input.identity,
  }).pipe(
    Effect.mapError(
      (error) => new WorkspaceRelayError({ message: error.message, notAllowed: error.notAllowed }),
    ),
  );
});

/**
 * Signs the workspace's sign-in out, which revokes its host and every device paired with it.
 * `revoked`: LibraOS confirmed it. The record stays while LibraOS could not be reached, with the
 * refresh token the trade rotated to, so Disconnect can try again; it goes once LibraOS answered.
 */
export const revokeWorkspaceHost = Effect.fn("WorkspaceRelay.revoke")(function* (name: string) {
  const record = yield* readWorkspaceHost(name);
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
    const out = yield* consoleCall(
      HttpClientRequest.post(`${record.consoleUrl}/v1/device/sign-out`).pipe(
        HttpClientRequest.bearerToken(read.token),
      ),
    );
    return out.status >= 200 && out.status < 300 ? ("revoked" as const) : ("unreachable" as const);
  }).pipe(Effect.orElseSucceed(() => "unreachable" as const));
  if (outcome !== "unreachable") yield* removeWorkspaceHost(name);
  return {
    revoked: outcome === "revoked",
    retry: outcome === "unreachable",
    environmentId: record.environmentId,
  };
});
