import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { readPosts } from "../Permissions.ts";
import { Feed } from "./Feed.aggregate.ts";
import { FeedNotFound } from "./FeedNotFound.rejection.ts";
import { FeedState, fold } from "./FeedState.ts";

/**
 * A feed as its workspace's members read it: its address, how its items
 * become posts, whether it is read, paused or stopped and why, since when
 * it fails and with what code, and when it is read next. The address may
 * hold a site's token: it is shown to the workspace's members only.
 */
export class FeedCard extends Domain.View(
  "FeedCard",
  {
    from: [Feed],
    key: Feed,
    middleware: [Session],
    rejects: [MissingPermission, FeedNotFound],
    state: FeedState,
    initial: { _tag: "Absent" },
    evolve: {
      FeedStarted: (s, e, { at }) => fold.FeedStarted(s, e, at),
      FeedChanged: (s, e) => fold.FeedChanged(s, e),
      FeedMoved: (s, e, { at }) => fold.FeedMoved(s, e, at),
      FeedPaused: (s, e, { at }) => fold.FeedPaused(s, e, at),
      FeedResumed: (s, e, { at }) => fold.FeedResumed(s, e, at),
      FeedRemoved: (s, e) => fold.FeedRemoved(s, e),
      ReadDue: (s, e) => fold.ReadDue(s, e),
      FeedRead: (s, e) => fold.FeedRead(s, e),
      FeedFailed: (s, e) => fold.FeedFailed(s, e),
      ItemsFound: (s, e, { at }) => fold.ItemsFound(s, e, at),
      FeedStopped: (s, e, { at }) => fold.FeedStopped(s, e, at),
    },
  },
  {
    description:
      "A feed: its address, how its items become posts, whether it is read, paused or stopped and why, since when it fails, and when it is read next. Needs post:read.",
  },
) {}

/** A member of the feed's workspace with post:read; a feed removed or never added is not found. */
export const FeedCardLive = FeedCard.toLayer(
  Effect.succeed(
    Effect.fn(function* (request, state) {
      if (state === null || state._tag !== "Following")
        return yield* FeedNotFound.make({ feedId: request.key.id });
      yield* memberWith(readPosts, state.workspaceId);
    }),
  ),
);
