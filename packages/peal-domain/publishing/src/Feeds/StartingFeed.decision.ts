import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { keptAddress } from "./Address.ts";
import { CreateFeed, FeedExists, FeedStarted } from "./CreateFeed.command.ts";
import { Feed, mayRun, templateRejection } from "./Feed.aggregate.ts";
import { standingOf } from "./FeedState.ts";
import {
  FeedFollowed,
  Follows,
  hourOf,
  maxFeeds,
  ReadAsked,
  TooManyFeeds,
} from "./Follows.aggregate.ts";
import { checkAddress, checkReads, starterOf } from "./Reading.ts";
import { keptTemplate } from "./Template.ts";

/**
 * Follow a feed as one decision across the feed and the workspace's
 * feeds: an address Peal reads, a template that writes posts, room under
 * the workspace's ten feeds and its thirty reads an hour. The feed acts as
 * whoever added it. Its first read, at once, is a baseline: what it holds
 * now is never made.
 */
export class StartingFeed extends Domain.Decision(CreateFeed, {
  reads: { feed: Feed, follows: Follows },
  keyOf: (cmd) => ({ feed: cmd.feedId, follows: cmd.workspaceId }),
  decide: Effect.fn(function* ({ feed, follows }, cmd, { now }) {
    const actor = yield* mayRun(cmd.workspaceId, cmd.mode);
    if (feed.state._tag !== "Absent") return yield* FeedExists.make({ feedId: cmd.feedId });
    yield* checkAddress(cmd.address);
    const invalid = templateRejection(cmd.template);
    if (invalid !== undefined) return yield* invalid;
    if (follows.state.feeds.length >= maxFeeds)
      return yield* TooManyFeeds.make({ allowed: maxFeeds });
    yield* checkReads(follows.state, now);

    return [
      feed.record(
        FeedStarted.make({
          workspaceId: cmd.workspaceId,
          address: keptAddress(cmd.address),
          mode: cmd.mode,
          socialAccounts: cmd.socialAccounts,
          template: keptTemplate(cmd.template),
          starter: starterOf(actor),
        }),
      ),
      follows.record(FeedFollowed.make({ feedId: cmd.feedId })),
      follows.record(ReadAsked.make({ hour: hourOf(now) })),
    ];
  }),
  reply: ({ feed }) => standingOf("_tag" in feed ? feed : (feed[0] ?? { _tag: "Absent" })),
}) {}
