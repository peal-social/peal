import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { expiryOf } from "../Retention.ts";
import { ExpirePost } from "./ExpirePost.command.ts";
import { PostMoved } from "./MovePost.command.ts";
import { Post } from "./Post.aggregate.ts";
import { PostRefreshed } from "./RecordRefresh.command.ts";
import { RefreshPost } from "./RefreshPost.command.ts";
import { SettlePost } from "./SettlePost.command.ts";
import { PostTracked } from "./TrackPost.command.ts";
import { PostUntracked } from "./UntrackPost.command.ts";

/** How long after a post stops being refreshed its history is compacted. */
export const settleAfter = "1 day";

/**
 * Arms each tracked post's next refresh, and its retention when it is
 * tracked: no cron scans for what is due. Each post has one refresh
 * deadline (`refresh:<targetId>`), which every new turn replaces, and one
 * retention deadline (`expire:<targetId>`); a redelivered event arms the
 * same ones again. A post no longer refreshed settles a day later
 * (`settle:<targetId>`), when its history is compacted.
 */
export class PostDeadlines extends Domain.Policy(
  "PostDeadlines",
  { from: Post, on: [PostTracked, PostRefreshed, PostMoved, PostUntracked] },
  { description: "Arms each tracked post's next refresh and the end of its retention." },
) {}

export const PostDeadlinesLive = PostDeadlines.toLayer(
  Effect.gen(function* () {
    const posts = yield* Post;
    return Effect.fn(function* ({ source, event }) {
      const targetId = source.id;
      if (event._tag === "PostUntracked") {
        yield* posts.schedule(new SettlePost({ targetId }), { after: settleAfter, commandId: `settle:${targetId}` });
        return;
      }
      if (event.next !== null) {
        yield* posts.schedule(new RefreshPost({ targetId, due: event.next }), {
          at: event.next,
          commandId: `refresh:${targetId}`,
        });
      }
      if (event._tag === "PostTracked") {
        yield* posts.schedule(new ExpirePost({ targetId }), {
          at: expiryOf(event.platform, event.publishedAt),
          commandId: `expire:${targetId}`,
        });
      }
    });
  }),
);
