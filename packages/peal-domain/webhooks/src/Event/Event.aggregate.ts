import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Payload } from "./Catalogue.ts";
import { EventId } from "./Event.id.ts";
import { EventExpired, ExpireEvent } from "./ExpireEvent.command.ts";
import { EventPublished } from "./PublishEvent.command.ts";

export const Published = Schema.TaggedStruct("Published", {
  workspaceId: WorkspaceId,
  occurredAt: Schema.DateTimeUtc,
  resourceId: Schema.String,
  payload: Payload,
  sample: Schema.Boolean,
  expired: Schema.Boolean,
});

export const EventState = Schema.Union([Schema.TaggedStruct("Absent", {}), Published]);
export type EventState = typeof EventState.Type;

/**
 * One event, keyed by its id, kept while a delivery of it may be attempted
 * and its log read. `Publication` and `Trial` publish it, with the
 * workspace's roster or the endpoint tested.
 */
export class Event extends Domain.Aggregate(
  "Event",
  {
    id: EventId,
    state: EventState,
    initial: { _tag: "Absent" },
    events: [EventPublished],
    commands: [ExpireEvent],
    keyOf: (command) => command.eventId,
    decide: {
      ExpireEvent: (s) => (s._tag === "Published" && !s.expired ? [EventExpired.make()] : []),
    },
    evolve: {
      EventPublished: (_, e) => ({
        _tag: "Published" as const,
        workspaceId: e.workspaceId,
        occurredAt: e.occurredAt,
        resourceId: e.resourceId,
        payload: e.payload,
        sample: e.sample,
        expired: false,
      }),
      EventExpired: (s) => (s._tag === "Published" ? { ...s, expired: true } : s),
    },
  },
  {
    description: "One event told to a workspace's endpoints, with the payload every attempt sends.",
  },
) {}
