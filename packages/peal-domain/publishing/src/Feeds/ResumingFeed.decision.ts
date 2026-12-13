import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Feed, mayRun } from "./Feed.aggregate.ts";
import { FeedNotFound } from "./FeedNotFound.rejection.ts";
import { standingOf } from "./FeedState.ts";
import { Follows, hourOf, ReadAsked } from "./Follows.aggregate.ts";
import { checkReads, starterOf } from "./Reading.ts";
import { FeedResumed, ResumeFeed } from "./ResumeFeed.command.ts";

/**
 * Set a paused or stopped feed going again, as one decision across the
 * feed and the workspace's reads this hour. A feed stopped because its
 * starter left is taken over by whoever resumes it.
 */
export class ResumingFeed extends Domain.Decision(ResumeFeed, {
  reads: { feed: Feed, follows: Follows },
  keyOf: (cmd) => ({ feed: cmd.feedId, follows: cmd.workspaceId }),
  decide: Effect.fn(function* ({ feed, follows }, cmd, { now }) {
    const s = feed.state;
    if (s._tag !== "Following" || s.workspaceId !== cmd.workspaceId)
      return yield* FeedNotFound.make({ feedId: cmd.feedId });
    const actor = yield* mayRun(cmd.workspaceId, s.mode);
    if (s.status._tag === "Active") return [];
    yield* checkReads(follows.state, now);

    const adopted = s.status._tag === "Stopped" && s.status.reason === "starterGone";
    return [
      feed.record(FeedResumed.make({ starter: adopted ? starterOf(actor) : null })),
      follows.record(ReadAsked.make({ hour: hourOf(now) })),
    ];
  }),
  reply: ({ feed }) => standingOf("_tag" in feed ? feed : (feed[0] ?? { _tag: "Absent" })),
}) {}
