import * as Domain from "@alchemy.run/domain";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { requireWorkspaceAccess } from "../shared/Authorization.ts";
import { Forbidden } from "../shared/Rejections.ts";
import { Session } from "../shared/Session.middleware.ts";
import { Queue, QueueSlot } from "./QueueAndWebhooks.aggregate.ts";

export const WorkspaceQueueSlotsViewState = Schema.Struct({
  slots: Schema.Array(QueueSlot),
  timeZone: Schema.NullOr(TimeZone),
});

export class WorkspaceQueueSlots extends Domain.View("WorkspaceQueueSlots", {
  events: [],
  evolve: {
    QueueSlotsConfigured: (_, event) => ({ slots: event.slots, timeZone: event.timeZone }),
  },
  from: [Queue],
  initial: { slots: [], timeZone: null },
  key: Queue,
  middleware: [Session],
  rejects: [Forbidden],
  state: WorkspaceQueueSlotsViewState,
  // A version above 0 makes each key read its own Queue events before it answers, so slots
  // saved before this view existed are there on the first read.
  version: 1,
}) {}

export const WorkspaceQueueSlotsLive = WorkspaceQueueSlots.toLayer(
  Effect.succeed(
    Effect.fn(function* (request) {
      yield* requireWorkspaceAccess(request.key.id, "workspace:read", "workspace:read");
    }),
  ),
);
