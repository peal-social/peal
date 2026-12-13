import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Announcements } from "../Announcements.ts";
import { Feed } from "./Feed.aggregate.ts";
import { FeedStopped } from "./StopFeed.command.ts";

/**
 * Whenever a feed stops by itself (not when a member stops it, nor when it
 * is done), tell the members who may act, keyed by the event.
 */
export class FeedStopping extends Domain.Policy(
  "FeedStopping",
  { from: Feed, on: [FeedStopped] },
  { description: "Tells the members who may act that a feed stopped by itself." },
) {}

export const FeedStoppingLive = FeedStopping.toLayer(
  Effect.gen(function* () {
    const states = yield* Feed;
    const announcements = yield* Announcements;

    return Effect.fn(function* ({ source, event, envelope }) {
      if (([] as ReadonlyArray<string>).includes(event.reason)) return;
      const state = yield* states.get(source);
      if (state._tag === "Absent") return;
      yield* announcements.announce({
        eventId: `${envelope.stream}:${envelope.seq}`,
        workspaceId: state.workspaceId,
        occurredAt: envelope.at,
        _tag: "FeedStopped",
        feedId: source.id,
        reason: event.reason,
      });
    });
  }),
);
