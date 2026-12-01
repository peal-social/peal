import { Option, Schema } from "effect";
import type { Kept } from "peal-domain-publishing/FollowUps/RuleState";
import { carries } from "peal-domain-publishing/FollowUps/Terms";
import type { Trigger } from "peal-domain-publishing/FollowUps/Terms";
import type { Target } from "peal-domain-publishing/Post/Target";
import { PlatformName } from "peal-domain-publishing/Rules/PlatformName";

// A follow-up rule as its pages read it, from the publishing model's
// `RuleDetails`; what the form holds, and the rule it asks for: plain
// values the views and the tests read without the model's client.

/** Why a rule ended, as the catalogue names it. */
export type EndedReason =
  | "stopped"
  | "completed"
  | "starterGone"
  | "channelGone";

/** A follow-up rule of the workspace. */
export interface FollowUpRule {
  readonly id: string;
  /** The post it follows up; none for a rule on every post of a channel. */
  readonly postId: string | null;
  /** The channel whose every new post it follows up; none for one post's. */
  readonly channelId: string | null;
  readonly comment: string | null;
  readonly repost: boolean;
  /** The likes it waits for; none when it waits a time instead. */
  readonly likes: number | null;
  /** The minutes it waits after the post went live; none when it waits for likes. */
  readonly minutes: number | null;
  readonly status: "active" | "paused" | "ended";
  readonly approval: "notNeeded" | "pending" | "approved";
  readonly endedReason: EndedReason | null;
}

const approvals = {
  Approved: "approved",
  NotNeeded: "notNeeded",
  Pending: "pending",
} as const;

const statuses = {
  Active: "active",
  Ended: "ended",
  Paused: "paused",
} as const;

// Why it ended, as the catalogue names it: a social account is a channel.
const endedReasonOf = (status: Kept["status"]): EndedReason | null => {
  if (status._tag !== "Ended") {
    return null;
  }

  return status.reason === "socialAccountGone" ? "channelGone" : status.reason;
};

/** The rule as its pages read it, from the model's details. */
export const ruleOf = (id: string, kept: Kept): FollowUpRule => {
  const { status } = kept;

  return {
    approval: approvals[kept.approval._tag],
    channelId:
      kept.scope._tag === "Account" ? kept.scope.socialAccountId : null,
    comment: kept.comment,
    endedReason: endedReasonOf(status),
    id,
    likes: kept.trigger._tag === "Likes" ? kept.trigger.likes : null,
    minutes: kept.trigger._tag === "Delay" ? kept.trigger.minutes : null,
    postId: kept.scope._tag === "Post" ? kept.scope.postId : null,
    repost: kept.repost,
    status: statuses[status._tag],
  };
};

/**
 * What a rule can send on a post: a comment, a repost, or both; none where
 * nothing of the post is on its way or live. The model has no read yet of
 * where rules act, so the form offers both, and the model refuses a rule
 * none of the post's channels can carry.
 */
export type FollowUpOffer = "both" | "comment" | "repost" | "none";

// Whether a target is on its way or live, and was not removed.
const followable = (target: Pick<Target, "status" | "removedAt">): boolean =>
  (target.status._tag === "Pending" ||
    target.status._tag === "Publishing" ||
    target.status._tag === "Published") &&
  target.removedAt === undefined;

const isPlatform = Schema.is(PlatformName);

// No platform known: what the model decides is offered.
const noPlatforms = new Map<string, string>();

const unknownPlatform = (socialAccountId: string): string | undefined =>
  noPlatforms.get(socialAccountId);

/**
 * What a rule may send on a post: what the platforms of its targets on
 * their way or live, not removed, carry (the model's `carries`); both
 * while a target's platform is not known, as the model then decides;
 * none when no target is on its way or live.
 */
export const followUpOfferOn = (
  post: {
    readonly targets: readonly (Pick<Target, "status" | "removedAt"> & {
      readonly socialAccountId?: string;
    })[];
  },
  platformOf: (socialAccountId: string) => string | undefined = unknownPlatform
): FollowUpOffer => {
  const live = post.targets.filter(followable);

  if (live.length === 0) {
    return "none";
  }

  const platforms = live.map((target) =>
    target.socialAccountId === undefined
      ? undefined
      : platformOf(target.socialAccountId)
  );

  if (platforms.some((platform) => platform === undefined)) {
    return "both";
  }

  const known = platforms.filter(isPlatform);
  const comment = known.some((platform) => carries(platform, "comment"));
  const repost = known.some((platform) => carries(platform, "repost"));

  if (comment && repost) {
    return "both";
  }

  if (comment) {
    return "comment";
  }

  return repost ? "repost" : "none";
};

/** Where a rule's comment or repost stands on one account, as `FollowUps.carries` words it. */
export type Carriage = "available" | "notAsked" | "notAllowed" | "notBuilt";

/** One account a rule reaches, as the model's `RuleReach` answers it. */
export interface Reached {
  readonly socialAccountId: string;
  readonly platform: string;
  readonly comment: boolean;
  readonly repost: boolean;
}

// LinkedIn's terms forbid both; elsewhere a platform Peal does not carry it on is not built yet.
const notCarried = (platform: string): Carriage =>
  platform === "linkedin" ? "notAllowed" : "notBuilt";

// One kind on one account: not asked, carried, or why not.
const carriage = (
  asked: boolean,
  carried: boolean,
  platform: string
): Carriage => {
  if (!asked) {
    return "notAsked";
  }

  return carried ? "available" : notCarried(platform);
};

/** What a rule does on one account: its comment and its repost. */
export interface Carried {
  readonly comment: Carriage;
  readonly repost: Carriage;
}

/** What a rule does on one account it reaches: its comment and its repost, each asked or not, carried there or not. */
export const carriedOf = (
  rule: Pick<FollowUpRule, "comment" | "repost">,
  reached: Reached
): Carried => ({
  comment: carriage(rule.comment !== null, reached.comment, reached.platform),
  repost: carriage(rule.repost, reached.repost, reached.platform),
});

/** The rules the follow-ups page lists: those that go on, then those that ended (the `Shelf`'s). */
export const rulesOnShelf = <A extends string>(
  shelf: {
    readonly followUpRule: readonly A[];
    readonly endedFollowUpRule: readonly A[];
  } | null
): readonly A[] =>
  shelf === null ? [] : [...shelf.followUpRule, ...shelf.endedFollowUpRule];

/** What the form holds while a member writes a rule. */
export interface FollowUpDraft {
  readonly comment: string;
  readonly likes: string;
  readonly repost: boolean;
}

export const freshFollowUp: FollowUpDraft = {
  comment: "",
  likes: "50",
  repost: false,
};

/** What the form asks the model to start on a post. */
export interface FollowUpRequest {
  readonly comment: string | null;
  readonly repost: boolean;
  readonly trigger: Trigger;
}

const likesPattern = /^\d{1,7}$/u;

/**
 * The rule the form asks for, or why not: likes that are not a whole
 * number from 1 (`likes`), or nothing to do (`nothing`). The model checks
 * the rest.
 */
export const followUpRequestOf = (
  draft: FollowUpDraft
): Option.Option<FollowUpRequest> | "likes" | "nothing" => {
  const comment = draft.comment.trim();
  const likes = draft.likes.trim();

  if (!likesPattern.test(likes) || Number(likes) < 1) {
    return "likes";
  }

  if (comment.length === 0 && !draft.repost) {
    return "nothing";
  }

  return Option.some({
    comment: comment.length === 0 ? null : comment,
    repost: draft.repost,
    trigger: { _tag: "Likes", likes: Number(likes) },
  });
};

/** The rule of a post that has not ended, if one has. */
export const ruleOfPost = (
  rules: readonly FollowUpRule[],
  postId: string
): FollowUpRule | undefined =>
  rules.find((rule) => rule.postId === postId && rule.status !== "ended");
