import { readRelayRouteFromUrl, relayBaseUrl, relayHostLabel } from "@t3tools/relay-session/route";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  adoptLibraosHost,
  ensureNoOtherRelay,
  ensureRemoteClientsAllowed,
} from "./libraosRelay.ts";
import { parseRelayUrl } from "./relayApi.ts";
import { addRelayToPairingUrl } from "./relayPairing.ts";
import { loadOrCreateHostKey, readRelayConfig, toBase64Url } from "./relayStore.ts";

// A cloud workspace's server as its own relay host (libraos/core#1941). The computer that runs
// LibraOS Engine signs the workspace in and registers it with the workspace's public keys; the
// server inside only ever receives that one host's token, on stdin, and keeps it as a computer
// that turned on remote access does. No account token or key enters the workspace.

/** What the computer registering the workspace needs from inside: public keys only. */
export const workspaceHostIdentity = Effect.fn("WorkspaceHost.identity")(function* (input: {
  readonly stateDir: string;
  readonly environmentId: string;
  readonly environmentKey: string;
}) {
  const hostKey = yield* Effect.promise(() => loadOrCreateHostKey(input.stateDir));
  const config = yield* Effect.promise(() => readRelayConfig(input.stateDir).catch(() => null));
  return {
    environmentId: input.environmentId,
    environmentKey: input.environmentKey,
    hostKey: toBase64Url(hostKey.publicKey),
    /** Already a LibraOS relay host: no sign-in is needed to reach it through the relay. */
    relay: config?.source === "libraos" && config.hostId !== null,
  };
});

export const WorkspaceHostGrant = Schema.Struct({
  consoleUrl: Schema.String,
  hostId: Schema.String.check(Schema.isNonEmpty()),
  hostToken: Schema.String.check(Schema.isNonEmpty()),
});
export type WorkspaceHostGrant = typeof WorkspaceHostGrant.Type;
const decodeGrant = Schema.decodeEffect(Schema.fromJsonString(WorkspaceHostGrant));

export class WorkspaceHostError extends Schema.TaggedError<WorkspaceHostError>()(
  "WorkspaceHostError",
  { message: Schema.String },
) {}

/** Keeps the host registration handed in on stdin; the running server connects within seconds. */
export const adoptWorkspaceHost = Effect.fn("WorkspaceHost.adopt")(function* (input: {
  readonly stateDir: string;
  /** The grant as JSON, read from stdin; never an argument. */
  readonly grant: string;
}) {
  const grant = yield* decodeGrant(input.grant.trim()).pipe(
    Effect.mapError(
      () => new WorkspaceHostError({ message: "The relay registration on stdin is unreadable." }),
    ),
  );
  const relayUrl = parseRelayUrl(grant.consoleUrl);
  if (typeof relayUrl === "string") return yield* new WorkspaceHostError({ message: relayUrl });
  const refused = (error: { readonly message: string }) =>
    new WorkspaceHostError({ message: error.message });
  yield* ensureRemoteClientsAllowed.pipe(Effect.mapError(refused));
  yield* ensureNoOtherRelay(input.stateDir).pipe(Effect.mapError(refused));
  return yield* adoptLibraosHost({
    stateDir: input.stateDir,
    consoleUrl: grant.consoleUrl,
    hostId: grant.hostId,
    hostToken: grant.hostToken,
  }).pipe(Effect.mapError(refused));
});

/**
 * A pairing link for a new credential at this host's relay address, with the relay route in its
 * fragment: a client pairs through the relay alone, never a forward. Null without a relay route.
 */
export const workspacePairingUrl = Effect.fn("WorkspaceHost.pairingUrl")(function* (input: {
  readonly stateDir: string;
  readonly credential: string;
  readonly expiresAt: number;
  readonly now: number;
  readonly pairingLinkId: string;
}) {
  const pairing = yield* Effect.promise(() =>
    addRelayToPairingUrl({
      stateDir: input.stateDir,
      // Replaced below by the relay's address, once the route names the host.
      pairingUrl: `http://127.0.0.1/pair#${new URLSearchParams([["token", input.credential]]).toString()}`,
      credential: input.credential,
      expiresAt: input.expiresAt,
      label: "Workspace",
      now: input.now,
      pairingLinkId: input.pairingLinkId,
    }),
  );
  const route = readRelayRouteFromUrl(pairing.pairingUrl);
  if (route === null || relayHostLabel(route.hostId) === null) return { pairingUrl: null };
  const url = new URL(pairing.pairingUrl);
  return { pairingUrl: `${relayBaseUrl(route).replace(/\/$/, "")}${url.pathname}${url.hash}` };
});
