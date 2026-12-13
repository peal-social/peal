import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Announcements } from "../Announcements.ts";
import { ThreadRead } from "./RecordRead.command.ts";
import { Thread } from "./Thread.aggregate.ts";

/**
 * Whenever a read of a post's thread finds comments for the first time,
 * tell the workspace's endpoints and members, keyed by the event.
 */
export class Telling extends Domain.Policy(
  "Telling",
  { from: Thread, on: [ThreadRead] },
  {
    description:
      "Tells the workspace's endpoints and members of the comments a read found for the first time.",
  },
) {}

export const TellingLive = Telling.toLayer(
  Effect.gen(function* () {
    const threads = yield* Thread;
    const announcements = yield* Announcements;

    return Effect.fn(function* ({ source, event, envelope }) {
      if (event.received.length === 0) return;
      const thread = yield* threads.get(source);
      if (thread._tag !== "Followed") return;
      yield* announcements.announce({
        _tag: "CommentsReceived",
        eventId: `${envelope.stream}:${envelope.seq}`,
        workspaceId: thread.workspaceId,
        occurredAt: envelope.at,
        socialAccountId: thread.socialAccountId,
        threadId: source.id,
        postId: thread.postId,
        commentIds: event.received,
      });
    });
  }),
);
