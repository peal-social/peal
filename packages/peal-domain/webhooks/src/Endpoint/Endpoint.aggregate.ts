import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { memberWith } from "peal-domain-shared/Permission";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { manageWebhooks } from "../Permissions.ts";
import { EndpointCreated } from "./CreateEndpoint.command.ts";
import { EndpointDeleted } from "./DeleteEndpoint.command.ts";
import { EndpointId } from "./Endpoint.id.ts";
import { EndpointNotFound } from "./EndpointNotFound.rejection.ts";
import { Headers } from "./Headers.ts";
import { Listing } from "./Listing.ts";
import { type Holdings, ReadHoldings } from "./ReadHoldings.command.ts";
import {
  DeliveriesFailing,
  EndpointDisabled,
  EndpointFailing,
  EndpointRecovered,
} from "./ReportAttempt.command.ts";
import { RotateSecret, SecretRotated } from "./RotateSecret.command.ts";
import { heldSecrets, rotated, Secret } from "./Secret.ts";
import { EndpointUpdated } from "./UpdateEndpoint.command.ts";
import { originOf } from "./Url.ts";

export const Registered = Schema.TaggedStruct("Registered", {
  workspaceId: WorkspaceId,
  listing: Listing,
  secret: Secret,
  headers: Schema.NullOr(Headers),
  // When every attempt started failing; null since one went through.
  failingSince: Schema.NullOr(Schema.DateTimeUtc),
  // The UTC day the workspace was last told a delivery failed for good.
  noticeDay: Schema.NullOr(Schema.String),
});
export type Registered = typeof Registered.Type;

export const EndpointState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Registered,
  Schema.TaggedStruct("Deleted", { workspaceId: WorkspaceId }),
]);
export type EndpointState = typeof EndpointState.Type;

/** The endpoint, when it is one of `workspaceId`'s; EndpointNotFound otherwise. */
export const registeredIn = (
  s: EndpointState,
  endpointId: EndpointId,
  workspaceId: WorkspaceId,
): Registered | EndpointNotFound =>
  s._tag === "Registered" && s.workspaceId === workspaceId
    ? s
    : EndpointNotFound.make({ endpointId });

/**
 * What a decision's reply answers of the endpoint it read: its listing as
 * it now stands (a decision's reply gets one state per name, typed as one
 * or many).
 */
export const listingOf = (state: EndpointState | ReadonlyArray<EndpointState>): Listing | null => {
  const [one] = "_tag" in state ? [state] : state;
  return one?._tag === "Registered" ? one.listing : null;
};

/** What the endpoint holds of the vault: `ReadHoldings`' reply. */
export const holdingsOf = (s: EndpointState): Holdings =>
  s._tag === "Registered"
    ? {
        state: "Registered",
        workspaceId: s.workspaceId,
        secretIds: heldSecrets(s.secret),
        setId: s.headers?.setId ?? null,
        origin: originOf(s.listing.url),
      }
    : {
        state: s._tag,
        workspaceId: s._tag === "Deleted" ? s.workspaceId : null,
        secretIds: [],
        setId: null,
        origin: null,
      };

const whileRegistered = (s: EndpointState, f: (r: Registered) => Registered): EndpointState =>
  s._tag === "Registered" ? f(s) : s;

/**
 * One endpoint, keyed by its id: its address and filters as members see
 * them, its secret's handles, its header set, and how its attempts have
 * gone. `Registration`, `Change`, `Removal` and `Reporting` decide with
 * the workspace's roster; rotating the secret is its own.
 */
export class Endpoint extends Domain.Aggregate(
  "Endpoint",
  {
    id: EndpointId,
    state: EndpointState,
    initial: { _tag: "Absent" },
    events: [
      EndpointCreated,
      EndpointUpdated,
      EndpointDeleted,
      EndpointFailing,
      EndpointRecovered,
      EndpointDisabled,
      DeliveriesFailing,
    ],
    commands: [RotateSecret, ReadHoldings],
    keyOf: (command) => command.endpointId,
    decide: {
      ReadHoldings: () => [],
      RotateSecret: Effect.fn(function* (s, cmd, { now }) {
        yield* memberWith(manageWebhooks, cmd.workspaceId);
        const endpoint = registeredIn(s, cmd.endpointId, cmd.workspaceId);
        if (endpoint._tag !== "Registered") return yield* endpoint;

        if (endpoint.secret.current === cmd.secretId) return [];
        return [SecretRotated.make({ secret: rotated(endpoint.secret, cmd.secretId, now) })];
      }),
    },
    evolve: {
      EndpointCreated: (_, e) => ({
        _tag: "Registered" as const,
        workspaceId: e.workspaceId,
        listing: e.listing,
        secret: e.secret,
        headers: e.headers,
        failingSince: null,
        noticeDay: null,
      }),
      EndpointUpdated: (s, e) =>
        whileRegistered(s, (r) => ({
          ...r,
          listing: e.listing,
          headers: e.headers,
          failingSince: e.failingSince,
        })),
      SecretRotated: (s, e) => whileRegistered(s, (r) => ({ ...r, secret: e.secret })),
      EndpointFailing: (s, e) => whileRegistered(s, (r) => ({ ...r, failingSince: e.since })),
      EndpointRecovered: (s) => whileRegistered(s, (r) => ({ ...r, failingSince: null })),
      EndpointDisabled: (s, e) =>
        whileRegistered(s, (r) => ({
          ...r,
          listing: {
            ...r.listing,
            status: { _tag: "Disabled" as const, reason: e.reason, at: e.at },
            updatedAt: e.at,
          },
        })),
      DeliveriesFailing: (s, e) => whileRegistered(s, (r) => ({ ...r, noticeDay: e.day })),
      EndpointDeleted: (_, e) => ({ _tag: "Deleted" as const, workspaceId: e.workspaceId }),
    },
    reply: {
      RotateSecret: (s) =>
        s._tag === "Registered"
          ? { endpoint: s.listing, secretIds: heldSecrets(s.secret) }
          : { endpoint: null, secretIds: [] },
      ReadHoldings: (s) => holdingsOf(s),
    },
  },
  {
    description:
      "One endpoint: its address, what it hears, its secret's handles and how its attempts have gone.",
  },
) {}
