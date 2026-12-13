import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { CalendarDay } from "peal-domain-shared/CalendarDay";

// From packages/peal-server/src/analytics/domain/post-metrics.ts and
// account-metrics.ts on main. Field names follow the APIs of the field:
// `comments` and `shares` where the old code said replies and reposts.

/**
 * The most a count can be: 2,147,483,647, what a store's integer column
 * holds. No post comes near it, so a server that says more (a Mastodon
 * server is anyone's) is not believed, and its answer fails to decode.
 */
export const maxCount = 2_147_483_647;

/** A count a platform keeps: a whole number, never negative. */
export const Count = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: maxCount }));
export type Count = typeof Count.Type;

/** A count only some platforms give: null where the platform gives none, which is never zero, in a total too. */
export const Given = Schema.NullOr(Count);

/** A nullable count added after earlier snapshots were stored: absent keys decode as null. */
const GivenAddedLater = Given.pipe(Schema.withDecodingDefaultKey(Effect.succeed(null)));

/** Origin of a tracked post: published through Peal or synced externally from the platform. */
export const PostSource = Schema.Literals(["peal", "external"]);
export type PostSource = typeof PostSource.Type;

/** Backward-compatible source field: rows stored before external syncing decode as `"peal"`. */
export const PostSourceAddedLater = PostSource.pipe(
  Schema.withDecodingDefaultKey(Effect.succeed("peal" as const)),
);

/**
 * A post's metrics on its platform at one moment. Likes are Mastodon's
 * favourites and Bluesky's likes, shares its boosts and reposts, comments
 * its replies; quotes where the platform counts them, impressions where it
 * tells them, clicks (on the post or its link), reach (social accounts that saw
 * it), saves (bookmarks) and views (video, reel or post views) on the
 * platforms that tell them. A count added later joins as nullable with a
 * null decoding default, so stored snapshots still decode.
 */
export const PostMetrics = Schema.Struct({
  likes: Count,
  comments: Count,
  shares: Count,
  quotes: Given,
  impressions: Given,
  clicks: Given,
  reach: Given,
  saves: Given,
  views: GivenAddedLater,
});
export type PostMetrics = typeof PostMetrics.Type;

/**
 * Total engagement interactions on a post or rollup: likes, comments,
 * shares, plus quotes and saves when reported by the platform.
 */
export const engagementOf = (
  metrics: Pick<PostMetrics, "likes" | "comments" | "shares" | "quotes" | "saves">,
): number =>
  metrics.likes + metrics.comments + metrics.shares + (metrics.quotes ?? 0) + (metrics.saves ?? 0);

/**
 * Derived engagement rate as a percentage (e.g. `5.25` means 5.25%),
 * rounded to 4 decimal places:
 *
 * `((likes + comments + shares + (quotes ?? 0) + (saves ?? 0)) / exposure) * 100`
 *
 * where `exposure` is the first positive count in `[impressions, reach, views]`.
 * Returns `null` when no positive exposure count is reported by the platform,
 * preserving null-vs-zero semantics (never fabricates `0`).
 */
export const engagementRateOf = (
  metrics: Pick<
    PostMetrics,
    "likes" | "comments" | "shares" | "quotes" | "saves" | "impressions" | "reach" | "views"
  >,
): number | null => {
  let exposure: number | null = null;
  if (metrics.impressions !== null && metrics.impressions > 0) exposure = metrics.impressions;
  else if (metrics.reach !== null && metrics.reach > 0) exposure = metrics.reach;
  else if (metrics.views !== null && metrics.views > 0) exposure = metrics.views;
  if (exposure === null) return null;
  return Math.round((engagementOf(metrics) / exposure) * 1_000_000) / 10_000;
};

/**
 * A social account's counters as its platform shows them now: its followers
 * (subscribers on YouTube), the social accounts it follows, the posts it has.
 * Null where the platform gives none or hides it.
 */
export const SocialAccountCounters = Schema.Struct({
  followers: Given,
  following: Given,
  posts: Given,
});
export type SocialAccountCounters = typeof SocialAccountCounters.Type;

/**
 * What a social account's platform counted for one UTC day, which a later
 * refresh may revise: its views and its reach, where it tells them. Only
 * days the platform dates itself are kept.
 */
export const SocialAccountDay = Schema.Struct({ day: CalendarDay, views: Given, reach: Given });
export type SocialAccountDay = typeof SocialAccountDay.Type;

/** What refreshing a social account found: its counters now, and the days counted since, 31 at most. */
export const SocialAccountMetrics = Schema.Struct({
  counters: SocialAccountCounters,
  days: Schema.Array(SocialAccountDay).check(Schema.isMaxLength(31)),
});
export type SocialAccountMetrics = typeof SocialAccountMetrics.Type;

/** Whether a social account's metrics tell anything at all: one that tells nothing keeps no empty day. */
export const tellsSomething = ({ counters, days }: SocialAccountMetrics): boolean =>
  counters.followers !== null ||
  counters.following !== null ||
  counters.posts !== null ||
  days.length > 0;
