import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { PostUntracked } from "./UntrackPost.command.ts";

/**
 * How a post's turn ended:
 *
 * - `counted`: the platform gave its metrics, saved as a snapshot.
 * - `missing`: the platform no longer shows it (deleted, not public).
 * - `failed`: reading this post failed, and only this post.
 * - `unpaid`: its platform bills reads and the workspace's allowance had
 *   no room today.
 * - `paused`: its social account is turned off, needs reconnecting, or does not
 *   allow reading; or the workspace does not read this platform.
 * - `putOff`: the platform or the gate put the read off.
 * - `disconnected`, `unsupported`: nothing will ever be read; the post is
 *   no longer tracked.
 *
 * Every turn but `putOff` waits for the next one on schedule; a put-off
 * one is tried at the social account's next slot.
 */
export const RefreshResult = Schema.Literals([
  "counted",
  "missing",
  "failed",
  "unpaid",
  "paused",
  "putOff",
  "disconnected",
  "unsupported",
]);
export type RefreshResult = typeof RefreshResult.Type;

/** A post's turn due at `due` ended as `result`; refreshed next at `next`, or never. */
export class PostRefreshed extends Domain.Event("PostRefreshed", {
  due: Schema.DateTimeUtc,
  result: RefreshResult,
  next: Schema.NullOr(Schema.DateTimeUtc),
}) {}

/**
 * Record how a post's turn due at `due` ended. `PostRefresh` sends it after
 * the read, and saves the metrics only when the reply says this turn is
 * the post's last refresh and the post was not removed meanwhile.
 */
export class RecordRefresh extends Domain.Command(
  "RecordRefresh",
  {
    input: { targetId: PostTargetId, due: Schema.DateTimeUtc, result: RefreshResult },
    events: [PostRefreshed, PostUntracked],
    // The post's last refresh, and whether it was removed from its platform.
    reply: { refreshedAt: Schema.NullOr(Schema.DateTimeUtc), removed: Schema.Boolean },
  },
  { description: "Records how a post's refresh ended, and when it is refreshed next." },
) {}
