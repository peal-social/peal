import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { retention } from "../Limits.ts";
import { Payload } from "./Catalogue.ts";
import { EventId } from "./Event.id.ts";
import { EventExpired, ExpireEvent } from "./ExpireEvent.command.ts";
import { EventPublished } from "./PublishEvent.command.ts";
import { EventRetained, RetainEvent } from "./RetainEvent.command.ts";

export const Published = Schema.TaggedStruct("Published", {
  workspaceId: WorkspaceId,
  sourceWorkspaceId: Schema.optionalKey(WorkspaceId),
  workspaceExternalId: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
  occurredAt: Schema.DateTimeUtc,
  resourceId: Schema.String,
  payload: Payload,
  sample: Schema.Boolean,
  retainUntil: Schema.optionalKey(Schema.DateTimeUtc),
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
    commands: [RetainEvent, ExpireEvent],
    keyOf: (command) => command.eventId,
    decide: {
      RetainEvent: (s, cmd) =>
        s._tag === "Published" &&
        !s.expired &&
        (s.retainUntil === undefined || DateTime.isGreaterThan(cmd.until, s.retainUntil))
          ? [EventRetained.make({ until: cmd.until })]
          : [],
      ExpireEvent: (s, _, { now }) =>
        s._tag === "Published" &&
        !s.expired &&
        (s.retainUntil === undefined || !DateTime.isLessThan(now, s.retainUntil))
          ? [EventExpired.make()]
          : [],
    },
    evolve: {
      EventPublished: (_, e, { at }) => ({
        _tag: "Published" as const,
        workspaceId: e.workspaceId,
        ...(e.sourceWorkspaceId === undefined ? {} : { sourceWorkspaceId: e.sourceWorkspaceId }),
        ...(e.workspaceExternalId === undefined
          ? {}
          : { workspaceExternalId: e.workspaceExternalId }),
        occurredAt: e.occurredAt,
        resourceId: e.resourceId,
        payload: e.payload,
        sample: e.sample,
        retainUntil: DateTime.addDuration(at, retention),
        expired: false,
      }),
      EventRetained: (s, e) => (s._tag === "Published" ? { ...s, retainUntil: e.until } : s),
      EventExpired: (s) => (s._tag === "Published" ? { ...s, expired: true } : s),
    },
  },
  {
    description: "One event told to a workspace's endpoints, with the payload every attempt sends.",
  },
) {}
