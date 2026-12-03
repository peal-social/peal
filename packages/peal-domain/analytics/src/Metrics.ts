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

/**
 * A post's metrics on its platform at one moment. Likes are Mastodon's
 * favourites and Bluesky's likes, shares its boosts and reposts, comments
 * its replies; quotes where the platform counts them, impressions where it
 * tells them, clicks (on the post or its link), reach (social accounts that saw
 * it) and saves (bookmarks) on the few that tell them. A count added later
 * joins as nullable, so stored snapshots still decode.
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
});
export type PostMetrics = typeof PostMetrics.Type;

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
