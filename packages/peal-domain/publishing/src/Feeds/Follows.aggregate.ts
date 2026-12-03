import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { FeedId } from "./Feed.id.ts";

// The old server's limits (`domain/feed.ts` on main).

/** The most feeds a workspace follows, whatever its plan. */
export const maxFeeds = 10;

/** How many reads of an address its members gave a workspace makes an hour. */
export const readsPerHour = 30;

/** A feed was added: it counts against the workspace's feeds. */
export class FeedFollowed extends Domain.Event("FeedFollowed", { feedId: FeedId }) {}

/** A member's request read an address at once (adding, moving or resuming a feed), in this UTC hour. */
export class ReadAsked extends Domain.Event("ReadAsked", { hour: Schema.String }) {}

/** A removed feed no longer counts. */
export class Unfollowed extends Domain.Event("Unfollowed", { feedId: FeedId }) {}

/** Stop counting a removed feed. Sent by `FeedTiming`; one not counted changes nothing. */
export class Unfollow extends Domain.Command(
  "Unfollow",
  { input: { workspaceId: WorkspaceId, feedId: FeedId }, events: [Unfollowed] },
  { description: "Stops counting a removed feed against the workspace's feeds." },
) {}

/** The workspace follows as many feeds as it may. */
export class TooManyFeeds extends Domain.Rejection(
  "TooManyFeeds",
  { allowed: Schema.Int },
  {
    httpApiStatus: 409,
    description: "The workspace follows as many feeds as it may: remove one first.",
  },
) {}

/** The workspace had as many addresses read this hour as it may: the next read is free in `retryAfterSeconds`. */
export class FeedReadsLimited extends Domain.Rejection(
  "FeedReadsLimited",
  { retryAfterSeconds: Schema.Int },
  {
    httpApiStatus: 429,
    description: "Too many feed addresses read this hour. Try again when the hour turns.",
  },
) {}

export const FollowsState = Schema.Struct({
  feeds: Schema.Array(FeedId),
  // The UTC hour the reads count in, as `2026-11-30T09`, and how many.
  hour: Schema.String,
  reads: Schema.Int,
});
export type FollowsState = typeof FollowsState.Type;

/** The UTC hour an instant falls in, as `2026-11-30T09`. */
export const hourOf = (at: DateTime.Utc): string => DateTime.formatIso(at).slice(0, 13);

/** How many reads the workspace has made in the hour of `now`. */
export const readsIn = (s: FollowsState, now: DateTime.Utc): number =>
  s.hour === hourOf(now) ? s.reads : 0;

/** Seconds until the next UTC hour. */
export const untilNextHour = (now: DateTime.Utc): number =>
  3600 - Math.floor((DateTime.toEpochMillis(now) % 3_600_000) / 1000);

/**
 * A workspace's feeds and the reads its members asked this hour: every
 * decision that adds a feed or reads an address at once reads it, so a
 * workspace never follows more than `maxFeeds` nor reads more than
 * `readsPerHour` addresses its members gave in one hour. The count is of
 * the current hour only: a decision's instances are named before it has a
 * clock, so the hour is a field of the state rather than of the id, and a
 * new hour starts the count again.
 */
export class Follows extends Domain.Aggregate(
  "Follows",
  {
    id: WorkspaceId,
    state: FollowsState,
    initial: { feeds: [], hour: "", reads: 0 },
    events: [FeedFollowed, ReadAsked],
    commands: [Unfollow],
    keyOf: (command) => command.workspaceId,
    decide: {
      Unfollow: (s, cmd) =>
        s.feeds.includes(cmd.feedId) ? [Unfollowed.make({ feedId: cmd.feedId })] : [],
    },
    evolve: {
      FeedFollowed: (s, e) =>
        s.feeds.includes(e.feedId) ? s : { ...s, feeds: [...s.feeds, e.feedId] },
      ReadAsked: (s, e) => ({ ...s, hour: e.hour, reads: s.hour === e.hour ? s.reads + 1 : 1 }),
      Unfollowed: (s, e) => ({ ...s, feeds: s.feeds.filter((id) => id !== e.feedId) }),
    },
  },
  { description: "A workspace's feeds, and how many addresses its members had read this hour." },
) {}
