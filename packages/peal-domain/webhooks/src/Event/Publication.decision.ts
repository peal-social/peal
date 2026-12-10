import * as Domain from "@alchemy.run/domain";
import { wants } from "../Endpoint/Listing.ts";
import { Roster } from "../Endpoint/Roster.aggregate.ts";
import { Event } from "./Event.aggregate.ts";
import { EventPublished, PublishEvent } from "./PublishEvent.command.ts";

/**
 * Publish an event to the endpoints of its workspace that want it, as the
 * roster has them at this instant. None wanting it records nothing: a
 * workspace where nobody listens keeps nothing. An event already published
 * records nothing more.
 */
export class Publication extends Domain.Decision(PublishEvent, {
  reads: { event: Event, roster: Roster },
  keyOf: (cmd) => ({ event: cmd.eventId, roster: cmd.workspaceId }),
  decide: ({ event, roster }, cmd) => {
    if (event.state._tag !== "Absent") return [];
    const endpointIds = Object.values(roster.state.endpoints)
      .filter((listing) => wants(listing, cmd.payload.type, cmd.socialAccountIds))
      .map((listing) => listing.endpointId);
    if (endpointIds.length === 0) return [];
    return [
      event.record(
        EventPublished.make({
          workspaceId: cmd.workspaceId,
          ...(cmd.sourceWorkspaceId === undefined
            ? {}
            : { sourceWorkspaceId: cmd.sourceWorkspaceId }),
          ...(cmd.workspaceExternalId === undefined
            ? {}
            : { workspaceExternalId: cmd.workspaceExternalId }),
          occurredAt: cmd.occurredAt,
          resourceId: cmd.resourceId,
          payload: cmd.payload,
          sample: false,
          endpointIds,
        }),
      ),
    ];
  },
}) {}
