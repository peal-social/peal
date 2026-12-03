import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { staffOnly } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { StaffOnly } from "peal-domain-shared/StaffOnly.rejection";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { EndpointId } from "./Endpoint.id.ts";
import { type Listing, Status } from "./Listing.ts";
import { Roster } from "./Roster.aggregate.ts";
import { hostOf } from "./Url.ts";

/**
 * An endpoint as the server's staff see it: the host its deliveries go
 * to, whether it is enabled and why not, how many event types it hears and
 * how many social accounts it names, and when it was created and changed.
 * Never its whole address, whose path or query may hold a secret of the
 * receiver's, its description, its header names or its secret.
 */
export const Overseen = Schema.Struct({
  endpointId: EndpointId,
  host: Schema.String,
  status: Status,
  eventTypes: Schema.Int,
  socialAccounts: Schema.Int,
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
});
export type Overseen = typeof Overseen.Type;

/** What staff see of a listing. */
export const overseenOf = (listing: Listing): Overseen => ({
  endpointId: listing.endpointId,
  host: hostOf(listing.url),
  status: listing.status,
  eventTypes: listing.eventTypes.length,
  socialAccounts: listing.socialAccountIds.length,
  createdAt: listing.createdAt,
  updatedAt: listing.updatedAt,
});

/** A workspace's endpoints, as the server's staff read them when a workspace asks for help. */
export class Oversight extends Domain.View(
  "Oversight",
  {
    from: [Roster],
    key: WorkspaceId,
    keyOf: {
      EndpointListed: ({ source }) => source.id,
      EndpointUnlisted: ({ source }) => source.id,
      WebhooksErased: ({ source }) => source.id,
    },
    middleware: [Session],
    rejects: [StaffOnly],
    state: Schema.Struct({ endpoints: Schema.Record(Schema.String, Overseen) }),
    initial: { endpoints: {} },
    evolve: {
      EndpointListed: (v, e) => ({
        endpoints: { ...v.endpoints, [e.endpointId]: overseenOf(e.listing) },
      }),
      EndpointUnlisted: (v, e) => ({
        endpoints: Object.fromEntries(
          Object.entries(v.endpoints).filter(([id]) => id !== e.endpointId),
        ),
      }),
      WebhooksErased: () => ({ endpoints: {} }),
    },
  },
  {
    description:
      "A workspace's webhook endpoints as the server's staff see them: each one's host, status (and why it is disabled), how many event types and social accounts it names, and when it was created and changed. Never its whole address, description, headers or secret. Staff only.",
  },
) {}

/** The server's staff only. */
export const OversightLive = Oversight.toLayer(
  Effect.succeed(
    Effect.fn(function* () {
      yield* staffOnly();
    }),
  ),
);
