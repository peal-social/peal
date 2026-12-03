import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { EndpointUnlisted } from "./DeleteEndpoint.command.ts";
import { EndpointListed } from "./EndpointListed.event.ts";
import { EraseWebhooks, WebhooksErased } from "./EraseWebhooks.command.ts";
import { Listing } from "./Listing.ts";

export const RosterState = Schema.Struct({ endpoints: Schema.Record(Schema.String, Listing) });
export type RosterState = typeof RosterState.Type;

/**
 * A workspace's endpoints, as they stand: what each hears and whether it
 * is enabled. Every decision that changes either records on it, so the
 * limit of endpoints holds, and `Publication` filters each event by the
 * endpoints as they are at that instant.
 */
export class Roster extends Domain.Aggregate(
  "Roster",
  {
    id: WorkspaceId,
    state: RosterState,
    initial: { endpoints: {} },
    events: [EndpointListed, EndpointUnlisted],
    commands: [EraseWebhooks],
    keyOf: (command) => command.workspaceId,
    decide: {
      EraseWebhooks: (s) => [
        WebhooksErased.make({ endpointIds: Object.values(s.endpoints).map((e) => e.endpointId) }),
      ],
    },
    evolve: {
      EndpointListed: (s, e) => ({ endpoints: { ...s.endpoints, [e.endpointId]: e.listing } }),
      EndpointUnlisted: (s, e) => ({
        endpoints: Object.fromEntries(
          Object.entries(s.endpoints).filter(([id]) => id !== e.endpointId),
        ),
      }),
      WebhooksErased: () => ({ endpoints: {} }),
    },
  },
  { description: "A workspace's endpoints: what each hears, and whether it is enabled." },
) {}
