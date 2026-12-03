import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { maxEndpoints } from "../Limits.ts";
import { readWebhooks } from "../Permissions.ts";
import { Listing } from "./Listing.ts";
import { Roster } from "./Roster.aggregate.ts";

/** A workspace's endpoints, by id, as its members see them. */
export class Endpoints extends Domain.View(
  "Endpoints",
  {
    from: [Roster],
    key: WorkspaceId,
    keyOf: {
      EndpointListed: ({ source }) => source.id,
      EndpointUnlisted: ({ source }) => source.id,
      WebhooksErased: ({ source }) => source.id,
    },
    middleware: [Session],
    rejects: [MissingPermission],
    state: Schema.Struct({ endpoints: Schema.Record(Schema.String, Listing) }),
    initial: { endpoints: {} },
    evolve: {
      EndpointListed: (v, e) => ({ endpoints: { ...v.endpoints, [e.endpointId]: e.listing } }),
      EndpointUnlisted: (v, e) => ({
        endpoints: Object.fromEntries(
          Object.entries(v.endpoints).filter(([id]) => id !== e.endpointId),
        ),
      }),
      WebhooksErased: () => ({ endpoints: {} }),
    },
  },
  {
    description: `The workspace's webhook endpoints by id (${maxEndpoints} at most): each one's address, description, event types, social accounts, header names, status (enabled, or disabled by a member, after five days of failures, or because the receiver answered 410 Gone), and when it was created and changed. Never a secret or a header's value. Needs webhooks:read.`,
  },
) {}

/** A member of that workspace with webhooks:read. */
export const EndpointsLive = Endpoints.toLayer(
  Effect.succeed(
    Effect.fn(function* (request) {
      yield* memberWith(readWebhooks, request.key);
    }),
  ),
);
