import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { memberWith } from "peal-domain-shared/Permission";
import { createPosts } from "../Permissions.ts";
import { keptAddress } from "./Address.ts";
import { Feed } from "./Feed.aggregate.ts";
import { FeedNotFound } from "./FeedNotFound.rejection.ts";
import { standingOf } from "./FeedState.ts";
import { Follows, hourOf, ReadAsked } from "./Follows.aggregate.ts";
import { FeedMoved, MoveFeed } from "./MoveFeed.command.ts";
import { checkAddress, checkReads } from "./Reading.ts";

/**
 * Read a feed at another address, as one decision across the feed and the
 * workspace's reads this hour: the new address is one Peal reads, and the
 * read it takes at once fits the hour.
 */
export class MovingFeed extends Domain.Decision(MoveFeed, {
  reads: { feed: Feed, follows: Follows },
  keyOf: (cmd) => ({ feed: cmd.feedId, follows: cmd.workspaceId }),
  decide: Effect.fn(function* ({ feed, follows }, cmd, { now }) {
    const s = feed.state;
    if (s._tag !== "Following" || s.workspaceId !== cmd.workspaceId)
      return yield* FeedNotFound.make({ feedId: cmd.feedId });
    yield* memberWith(createPosts, cmd.workspaceId);
    yield* checkAddress(cmd.address);
    yield* checkReads(follows.state, now);

    return [
      feed.record(FeedMoved.make({ address: keptAddress(cmd.address) })),
      follows.record(ReadAsked.make({ hour: hourOf(now) })),
    ];
  }),
  reply: ({ feed }) => standingOf("_tag" in feed ? feed : (feed[0] ?? { _tag: "Absent" })),
}) {}
