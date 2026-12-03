import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { PostRejected } from "../Approval/RejectPost.command.ts";
import { namedBy } from "../Rules/Check.ts";
import { PostCancelled } from "./CancelPost.command.ts";
import { PostEdited } from "./EditPost.command.ts";
import { Files } from "./Files.external.ts";
import { Post } from "./Post.aggregate.ts";
import { PostFinished } from "./PostFinished.event.ts";
import { ApprovalRequested, PostScheduled } from "./SchedulePost.command.ts";
import { PostUnscheduled } from "./UnschedulePost.command.ts";

/**
 * Whenever a post gets a time, hold every file it shows; whenever it stops
 * going out (back to draft, cancelled, finished), let them go. A file it
 * cannot hold is logged and left: the post keeps its time, and the gate
 * refuses the part when it is due. A post with a time changed in place
 * (`RevisePost`) lets go the files it shows no more (`PostEdited.released`).
 * Every call is named after the event, and holding and releasing are safe
 * to repeat.
 */
export class Holding extends Domain.Policy(
  "Holding",
  {
    from: Post,
    on: [
      PostScheduled,
      ApprovalRequested,
      PostRejected,
      PostUnscheduled,
      PostCancelled,
      PostFinished,
      PostEdited,
    ],
  },
  { description: "Holds the files a post shows while it is on its way, and lets them go after." },
) {}

export const HoldingLive = Holding.toLayer(
  Effect.gen(function* () {
    const posts = yield* Post;
    const files = yield* Files;
    return Effect.fn(function* ({ source, event, envelope }) {
      const post = yield* posts.get(source);
      if (post._tag !== "Created") return;
      const occurrence = `${envelope.stream}:${envelope.seq}`;
      if (event._tag === "PostEdited") {
        for (const assetId of event.released ?? []) {
          yield* files.release({
            assetId,
            workspaceId: post.workspaceId,
            postId: source.id,
            occurrence,
          });
        }
        return;
      }
      // What it shows on any social account, and what its options name (a thumbnail, a cover).
      const assets = namedBy(post.content, post.targets).assetIds;
      const holds = event._tag === "PostScheduled" || event._tag === "ApprovalRequested";
      for (const assetId of assets) {
        const args = { assetId, workspaceId: post.workspaceId, postId: source.id, occurrence };
        if (holds) {
          yield* files
            .hold(args)
            .pipe(
              Effect.catchTag("FileUnavailable", () =>
                Effect.logWarning("A scheduled post shows a file it cannot hold"),
              ),
            );
        } else {
          yield* files.release(args);
        }
      }
    });
  }),
);
