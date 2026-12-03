import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import type { Credential } from "peal-domain-shared/Credential";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { Approvals } from "../Approval/ChooseApprovals.command.ts";
import { schedulePosts } from "../Permissions.ts";
import type { PlatformName } from "../Rules/PlatformName.ts";

// From packages/peal-server/src/publishing/domain/follow-up-rule.ts,
// follow-up.ts and follow-up-support.ts on main. The limits are the
// owner's to change.

/** The most rules a workspace keeps active or paused. */
export const maxRulesPerWorkspace = 100;

/** The most follow-ups a social account carries out a UTC day, every rule together. */
export const maxPerSocialAccountDay = 10;

/**
 * How long after a post went live on a social account a rule still acts on it: a
 * post that has not reached the threshold by then never will be followed up.
 */
export const window = Duration.days(7);

/** The fewest and most likes a rule waits for. */
export const minLikes = 1;
export const maxLikes = 1_000_000;

/** The longest a rule waits after a post went live before it follows it up: the window. */
export const maxDelayMinutes = 7 * 24 * 60;

/** The longest comment a rule keeps. */
export const maxCommentLength = 10_000;

/** A follow-up put off waits this long the first time, doubled each time, this long at most. */
export const putOffFirst = Duration.minutes(10);
export const putOffMost = Duration.hours(6);

/**
 * What a follow-up does: publish the rule's comment under the post, as the
 * social account's own reply (`comment`), or repost the post (`repost`). Stored:
 * add a name, never rename or remove one.
 */
export const Kind = Schema.Literals(["comment", "repost"]);
export type Kind = typeof Kind.Type;

/**
 * When a rule follows a post up: once it has `likes` likes, as analytics
 * last counted them (the old server's only trigger), or `minutes` after it
 * went live on the social account.
 */
export const Trigger = Schema.Union([
  Schema.TaggedStruct("Likes", {
    likes: Schema.Int.check(Schema.isBetween({ minimum: minLikes, maximum: maxLikes })),
  }),
  Schema.TaggedStruct("Delay", {
    minutes: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: maxDelayMinutes })),
  }),
]);
export type Trigger = typeof Trigger.Type;

/**
 * What a rule acts on: one post, on each of its social accounts where a follow-up
 * can go, or every post a social account publishes after the rule started.
 */
export const Scope = Schema.Union([
  Schema.TaggedStruct("Post", { postId: PostId }),
  Schema.TaggedStruct("Account", { socialAccountId: SocialAccountId }),
]);
export type Scope = typeof Scope.Type;

/**
 * Whether Peal carries out a kind of follow-up on a platform, read from
 * each platform's pages (2026-11-14): the social account's own reply on Bluesky,
 * Mastodon and X, a repost on Bluesky and Mastodon. LinkedIn's terms
 * forbid both; the other platforms have no way, or it is not built.
 */
export const carries = (platform: PlatformName, kind: Kind): boolean =>
  kind === "comment"
    ? platform === "bluesky" || platform === "mastodon" || platform === "x"
    : platform === "bluesky" || platform === "mastodon";

/** How long a follow-up put off for the `n`-th time waits: 10 minutes doubled each time, 6 hours at most. */
export const putOffAfter = (n: number): Duration.Duration =>
  Duration.min(Duration.times(putOffFirst, 2 ** Math.max(0, Math.min(n - 1, 10))), putOffMost);

/** The UTC day an instant falls in, as `2026-11-30`. */
export const dayOf = (at: DateTime.Utc): string => DateTime.formatIsoDateUtc(at);

/** The next UTC midnight after `at`: when a full day lets the next follow-ups go. */
export const nextDay = (at: DateTime.Utc): DateTime.Utc =>
  DateTime.add(DateTime.makeUnsafe(`${dayOf(at)}T00:00:00Z`), { days: 1 });

/**
 * Whether the workspace holds the starter's posts for an approval, as they
 * are now: what a rule they started sends then waits for one too.
 */
export const isHeld = (
  approvals: Approvals,
  permissions: ReadonlyArray<string>,
  via: Credential | undefined,
): boolean =>
  approvals === "always" ||
  (approvals === "contributorsAndApplications" &&
    !(permissions.includes(schedulePosts) && (via === undefined || via._tag === "Session")));
