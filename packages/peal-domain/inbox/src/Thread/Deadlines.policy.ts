import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import { removalOf } from "./Cadence.ts";
import { CloseThread } from "./CloseThread.command.ts";
import { ExpireComments } from "./ExpireComments.command.ts";
import { ThreadFollowed } from "./FollowThread.command.ts";
import { ThreadRead } from "./RecordRead.command.ts";
import { RemoveThread } from "./RemoveThread.command.ts";
import { Thread } from "./Thread.aggregate.ts";
import { ThreadEnded } from "./ThreadEnded.event.ts";

/**
 * A thread's clock, with no cron scanning for what is due: its window's
 * end (`close:<id>`), the platform's bound on keeping, armed again at each
 * read that moves it (`refresh:<id>`), and its removal 30 days after it
 * ended (`remove:<id>`). Each command id names the thread, so arming again
 * replaces the earlier deadline, and a deadline that no longer applies
 * finds a state that records nothing.
 */
export class Deadlines extends Domain.Policy(
  "Deadlines",
  { from: Thread, on: [ThreadFollowed, ThreadRead, ThreadEnded] },
  { description: "Arms a thread's window end, its platform's bound on keeping, and its removal." },
) {}

export const DeadlinesLive = Deadlines.toLayer(
  Effect.gen(function* () {
    const threads = yield* Thread;

    return Effect.fn(function* ({ source, event, envelope }) {
      yield* Match.valueTags(event, {
        ThreadFollowed: (followed) =>
          threads.schedule(CloseThread.make({ threadId: source.id }), {
            at: followed.windowEndsAt,
            commandId: `close:${source.id}`,
          }),
        ThreadRead: (read) =>
          read.refreshBy === null
            ? Effect.void
            : threads.schedule(ExpireComments.make({ threadId: source.id }), {
                at: read.refreshBy,
                commandId: `refresh:${source.id}`,
              }),
        ThreadEnded: () =>
          threads
            .schedule(RemoveThread.make({ threadId: source.id }), {
              at: removalOf(envelope.at),
              commandId: `remove:${source.id}`,
            })
            .pipe(
              Effect.flatMap(() =>
                threads
                  .unschedule(source, `close:${source.id}`)
                  .pipe(
                    Effect.catchTag(
                      ["AlreadyExecuted", "AlreadyCancelled", "NotScheduled"],
                      () => Effect.void,
                    ),
                  ),
              ),
            ),
      });
    });
  }),
);
