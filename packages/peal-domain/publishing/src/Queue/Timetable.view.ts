import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { readPosts } from "../Permissions.ts";
import { Queue, QueueState, queueFold } from "./Queue.aggregate.ts";
import { QueueNotFound } from "./QueueNotFound.rejection.ts";

/**
 * A queue as its workspace's members read it: its name, its week, its zone,
 * its social accounts and the times posts hold from now on. `nextSlotOf` gives
 * the time a post added now would take: advice, since the time is decided
 * when the post is added.
 */
export class Timetable extends Domain.View(
  "Timetable",
  {
    from: [Queue],
    key: Queue,
    middleware: [Session],
    rejects: [MissingPermission, QueueNotFound],
    state: QueueState,
    initial: { _tag: "Absent" },
    evolve: {
      QueueCreated: (s, e) => queueFold.QueueCreated(s, e),
      QueueChanged: (s, e) => queueFold.QueueChanged(s, e),
      QueueRemoved: (s, e) => queueFold.QueueRemoved(s, e),
      SlotHeld: (s, e, { at }) => queueFold.SlotHeld(s, e, at),
      SlotFreed: (s, e) => queueFold.SlotFreed(s, e),
      QueueReshuffled: (s, e) => queueFold.QueueReshuffled(s, e),
    },
  },
  {
    description:
      "A queue: its name, the times of the week its posts go out at, its time zone, its social accounts, and the times posts hold from now on. Needs post:read.",
  },
) {}

/** A member of the queue's workspace with post:read; a queue removed or never saved is not found. */
export const TimetableLive = Timetable.toLayer(
  Effect.succeed(
    Effect.fn(function* (request, state) {
      if (state === null || state._tag !== "Kept")
        return yield* QueueNotFound.make({ queueId: request.key.id });
      yield* memberWith(readPosts, state.workspaceId);
    }),
  ),
);
