import { Schema } from "effect";

import { InstantSchema } from "./instant.ts";
import { PlatformSchema } from "./platform.ts";
import { postOrChannel } from "./post-or-channel.ts";
import { PostOriginSchema } from "./posts.ts";

// The limits below are the server's
// (src/publishing/domain/follow-ups/follow-up-*.ts and
// src/publishing/application/follow-ups/follow-up-rules.ts): a test keeps
// them equal.

/** The most rules a workspace keeps active or paused. */
export const maxFollowUpRulesPerWorkspace = 100;

/** The fewest likes a rule waits for. */
export const minLikesThreshold = 1;

/** The most likes a rule waits for. */
export const maxLikesThreshold = 1_000_000;

/** How many days after a post went live on a channel a rule acts on it. */
export const followUpWindowDays = 7;

/** The most follow-ups a channel carries out a UTC day, every rule together. */
export const maxFollowUpsPerChannelDay = 10;

/** The longest comment a rule keeps, whatever the platform. */
export const maxFollowUpCommentLength = 10_000;

/** How many of a rule's follow-ups its view shows, newest first. */
export const followUpsShown = 20;

/** How many rules a page holds, unless `limit` says otherwise. */
export const defaultFollowUpPageSize = 50;

/** The most rules a page holds. */
export const maxFollowUpPageSize = 100;

export const FollowUpKindSchema = Schema.Literals([
  "comment",
  "repost",
]).annotate({
  description:
    "What a follow-up does. `comment`: publishes the rule's comment under the post. `repost`: reposts the post.",
  identifier: "FollowUpKind",
});

export type FollowUpKind = typeof FollowUpKindSchema.Type;

export const FollowUpRuleStatusSchema = Schema.Literals([
  "active",
  "paused",
  "ended",
]).annotate({
  description:
    "Where a follow-up rule is. `active`: it acts. `paused`: it sends nothing until it is set going again. `ended`: it acts no more, and `endedReason` says why.",
  identifier: "FollowUpRuleStatus",
});

export type FollowUpRuleStatus = typeof FollowUpRuleStatusSchema.Type;

export const FollowUpEndReasonSchema = Schema.Literals([
  "stopped",
  "completed",
  "starterGone",
  "channelGone",
]).annotate({
  description:
    "Why a follow-up rule ended. `stopped`: a member stopped it. `completed`: every follow-up it armed on its post ended. `starterGone`: whoever started it can no longer publish. `channelGone`: its channel was disconnected.",
  identifier: "FollowUpEndReason",
});

export type FollowUpEndReason = typeof FollowUpEndReasonSchema.Type;

export const FollowUpApprovalStateSchema = Schema.Literals([
  "notNeeded",
  "pending",
  "approved",
]).annotate({
  description:
    "Whether what a rule sends was approved. `notNeeded`: whoever wrote it publishes without an approval. `pending`: it waits for a member who approves posts to approve it. `approved`: a member approved it.",
  identifier: "FollowUpApprovalState",
});

export type FollowUpApprovalState = typeof FollowUpApprovalStateSchema.Type;

export const FollowUpAbilitySchema = Schema.Literals([
  "available",
  "notAsked",
  "noApi",
  "review",
  "notBuilt",
  "notAllowed",
  "turnedOff",
  "reconnect",
  "notCounted",
  "textTooLong",
]).annotate({
  description:
    "Whether a kind of follow-up can go out on a channel. `available`: it can. `notAsked`: the rule does not ask for it. The other values say why not. `noApi`: the platform has no way to do it. `review`: it waits on the platform's review of Peal. `notBuilt`: Peal has not built it. `notAllowed`: the platform's rules forbid an app to do it by itself. `turnedOff`: the operator turned it off. `reconnect`: the channel must be connected again to grant the permission. `notCounted`: Peal counts no likes there. `textTooLong`: the comment is longer than the platform takes.",
  identifier: "FollowUpAbility",
});

export type FollowUpAbility = typeof FollowUpAbilitySchema.Type;

export const ChannelFollowUpsSchema = Schema.Struct({
  channelId: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The channel's id.",
  }),
  comment: FollowUpAbilitySchema.annotateKey({
    description:
      "Whether the rule's comment can go out on the channel, or why not.",
  }),
  platform: PlatformSchema.annotateKey({
    description: "The channel's platform.",
  }),
  repost: FollowUpAbilitySchema.annotateKey({
    description:
      "Whether the rule's repost can go out on the channel, or why not.",
  }),
}).annotate({
  description: "What a channel can carry of a follow-up rule, kind by kind.",
  identifier: "ChannelFollowUps",
});

export type ChannelFollowUps = typeof ChannelFollowUpsSchema.Type;

export const PlatformFollowUpCommentSchema = Schema.Literals([
  "available",
  "noApi",
  "review",
  "notBuilt",
  "notAllowed",
  "turnedOff",
  "notCounted",
]).annotate({
  description:
    "Whether a rule's comment can go out on a platform, on this server, before any channel's own standing. `available`: it can. `noApi`, `review`, `notBuilt` and `notAllowed` come from the platform, as `FollowUpAbility` says. `turnedOff`: this server sends no later part of a post there (X without its threads). `notCounted`: Peal counts no likes there.",
  identifier: "PlatformFollowUpComment",
});

export type PlatformFollowUpComment = typeof PlatformFollowUpCommentSchema.Type;

export const PlatformFollowUpRepostSchema = Schema.Literals([
  "available",
  "noApi",
  "notBuilt",
  "notAllowed",
  "notCounted",
]).annotate({
  description:
    "Whether a rule's repost can go out on a platform, on this server, before any channel's own standing. `available`: it can. `noApi`, `notBuilt` and `notAllowed` come from the platform, as `FollowUpAbility` says. `notCounted`: Peal counts no likes there.",
  identifier: "PlatformFollowUpRepost",
});

export type PlatformFollowUpRepost = typeof PlatformFollowUpRepostSchema.Type;

export const PlatformFollowUpsSchema = Schema.Struct({
  comment: PlatformFollowUpCommentSchema.annotateKey({
    description:
      "Whether a rule's comment can go out on the platform, or why not.",
  }),
  platform: PlatformSchema.annotateKey({ description: "The platform." }),
  repost: PlatformFollowUpRepostSchema.annotateKey({
    description:
      "Whether a rule's repost can go out on the platform, or why not.",
  }),
}).annotate({
  description:
    "What a follow-up rule can carry on a platform, on this server, kind by kind. A channel there may still need to be connected again (a Bluesky repost), or take a shorter comment.",
  identifier: "PlatformFollowUps",
});

export type PlatformFollowUps = typeof PlatformFollowUpsSchema.Type;

export const FollowUpRefusalSchema = Schema.Literals([
  "noAction",
  "emptyComment",
  "postCancelled",
  "noChannel",
  "alreadyFollowedUp",
  "windowPassed",
  "channels",
]).annotate({
  description:
    "Why a follow-up rule was refused (`FollowUpNotPossible`). `noAction`: it asks for neither a comment nor a repost. `emptyComment`: its comment is empty. `postCancelled`: its post was cancelled. `noChannel`: its post goes to no channel. `alreadyFollowedUp`: another rule already follows up all it asks on the post. `windowPassed`: nothing of the post is left to publish, and no channel it went out on can still be followed up. `channels`: no channel can carry what it asks, or its comment is too long for each channel that could.",
  identifier: "FollowUpRefusal",
});

export type FollowUpRefusal = typeof FollowUpRefusalSchema.Type;

export const FollowUpStatusSchema = Schema.Literals([
  "armed",
  "waiting",
  "sending",
  "sent",
  "failed",
  "unconfirmed",
  "expired",
  "cancelled",
]).annotate({
  description:
    "Where a follow-up is. `armed`: it waits for the likes threshold until `until`. `waiting`: its channel must be connected again to carry it (a Bluesky repost before the account granted reposts); it is armed once it can, until `until`. `sending`: it is going out. `sent`: it went out. `failed`: it could not go out, and `reason` says why. `unconfirmed`: it may be live, so check the platform; Peal never sends it again. `expired`: its window passed. `cancelled`: it was given up.",
  identifier: "FollowUpStatus",
});

export type FollowUpStatus = typeof FollowUpStatusSchema.Type;

export const FollowUpSchema = Schema.Struct({
  armedAt: InstantSchema.annotateKey({
    description:
      "When it was armed, in UTC (ISO 8601): when its post went live on the channel, or when its rule started.",
  }),
  channelId: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The id of the channel it acts on.",
  }),
  id: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The follow-up's id.",
  }),
  kind: FollowUpKindSchema.annotateKey({
    description: "Whether it comments or reposts.",
  }),
  likes: Schema.NullOr(Schema.Int).annotateKey({
    description:
      "The likes analytics counted when the threshold was reached; null before.",
  }),
  notBefore: Schema.NullOr(InstantSchema).annotateKey({
    description:
      "When it is tried next, in UTC (ISO 8601), once it was put off: by the platform (unreachable, or slowing the account down), or by Peal, as its rule could not act when it was to go. Nothing goes out before then. Null unless armed and put off.",
  }),
  permalink: Schema.NullOr(Schema.String).annotateKey({
    description:
      "The comment's or the repost's public address, once sent, when the platform gives one; null otherwise.",
  }),
  platformPostId: Schema.NullOr(Schema.String).annotateKey({
    description:
      "The platform's id of the comment or the repost, once sent; null before.",
  }),
  postId: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The id of the post it follows up.",
  }),
  reason: Schema.NullOr(Schema.String).annotateKey({
    description:
      "Why it failed (the platform's or Peal's code), was not confirmed, expired or was cancelled; null otherwise. An expiry says `belowThreshold`, `paused`, `notApproved`, `dailyLimit`, `windowEnded` (the platform put it off until its window ended) or `notGranted` (its channel was never connected again).",
  }),
  sentAt: Schema.NullOr(InstantSchema).annotateKey({
    description: "When it went out, in UTC (ISO 8601); null unless sent.",
  }),
  status: FollowUpStatusSchema.annotateKey({
    description: "Where the follow-up is.",
  }),
  targetId: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description:
      "The id of the post's target on the channel: the post's publication there.",
  }),
  triggeredAt: Schema.NullOr(InstantSchema).annotateKey({
    description:
      "When the likes threshold was reached, in UTC (ISO 8601); null before.",
  }),
  until: Schema.NullOr(InstantSchema).annotateKey({
    description: `Until when it waits for the threshold, or for its channel to carry it, in UTC (ISO 8601): ${String(followUpWindowDays)} days after the post went live. Null unless armed or waiting.`,
  }),
}).annotate({
  description:
    "What a follow-up rule armed on one channel a post went out on, and what became of it.",
  identifier: "FollowUp",
});

export type FollowUp = typeof FollowUpSchema.Type;

export const FollowUpRuleSchema = Schema.Struct({
  approval: FollowUpApprovalStateSchema.annotateKey({
    description: "Whether what the rule sends was approved.",
  }),
  approvedAt: Schema.NullOr(InstantSchema).annotateKey({
    description:
      "When it was approved, in UTC (ISO 8601); null unless approved.",
  }),
  approvedBy: Schema.NullOr(
    Schema.String.annotate({ format: "uuid" })
  ).annotateKey({
    description:
      "The id of the member who approved it; null unless approved, and once their account closed.",
  }),
  channels: Schema.Array(ChannelFollowUpsSchema).annotateKey({
    description:
      "What each channel it acts on can carry, kind by kind: its post's channels, or its channel.",
  }),
  channelId: Schema.NullOr(
    Schema.String.annotate({ format: "uuid" })
  ).annotateKey({
    description:
      "The id of the channel whose posts it acts on; null for a post's rule.",
  }),
  comment: Schema.NullOr(Schema.String).annotateKey({
    description: "The comment it publishes under the post; null for none.",
  }),
  createdAt: InstantSchema.annotateKey({
    description: "When the rule was started, in UTC (ISO 8601).",
  }),
  endedReason: Schema.NullOr(FollowUpEndReasonSchema).annotateKey({
    description: "Why it ended; null unless it did.",
  }),
  followUps: Schema.Array(FollowUpSchema).annotateKey({
    description: `What it armed, newest first: its latest ${String(followUpsShown)}.`,
  }),
  id: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The rule's id.",
  }),
  likes: Schema.Int.annotateKey({
    description: "How many likes a post must have before the rule acts on it.",
  }),
  postId: Schema.NullOr(Schema.String.annotate({ format: "uuid" })).annotateKey(
    {
      description: "The id of the post it acts on; null for a channel's rule.",
    }
  ),
  repost: Schema.Boolean.annotateKey({
    description: "Whether it reposts the post.",
  }),
  startedBy: Schema.NullOr(
    Schema.String.annotate({ format: "uuid" })
  ).annotateKey({
    description:
      "The id of the member who started it; null for an API key, or once they left Peal.",
  }),
  startedVia: PostOriginSchema.annotateKey({
    description:
      "How it was started: in the web app, with an API key or through an application. It acts as that.",
  }),
  status: FollowUpRuleStatusSchema.annotateKey({
    description: "Whether the rule acts, or why not.",
  }),
}).annotate({
  description:
    "A rule that follows the workspace's own posts up once they have enough likes: a comment under the post, a repost of it, or both, once each.",
  identifier: "FollowUpRule",
});

export type FollowUpRule = typeof FollowUpRuleSchema.Type;

export const FollowUpRulePageSchema = Schema.Struct({
  items: Schema.Array(FollowUpRuleSchema).annotateKey({
    description: "The rules of this page, oldest first.",
  }),
  nextCursor: Schema.NullOr(Schema.String).annotateKey({
    description:
      "Pass it as `cursor` for the next page; null on the last page.",
  }),
}).annotate({
  description: "A page of the workspace's follow-up rules, oldest first.",
  identifier: "FollowUpRulePage",
});

export type FollowUpRulePage = typeof FollowUpRulePageSchema.Type;

const LikesSchema = Schema.Int.check(
  Schema.isBetween({ maximum: maxLikesThreshold, minimum: minLikesThreshold })
);

const likesDescription = `How many likes a post must have, as analytics last counted them, before the rule acts on it: from ${String(minLikesThreshold)} to 1,000,000.`;

const nul = String.fromCodePoint(0);

const CommentSchema = Schema.String.check(
  Schema.isMaxLength(maxFollowUpCommentLength),
  Schema.makeFilter(
    (text: string) => !text.includes(nul) && text.isWellFormed(),
    {
      expected: "text without NUL characters or unpaired surrogates",
    }
  )
);

const commentDescription = `The comment it publishes under the post, as the account's own reply: ${String(maxFollowUpCommentLength)} characters at most, and no longer than each channel's platform takes.`;

export const NewFollowUpRuleSchema = Schema.Struct({
  channelId: Schema.optionalKey(
    Schema.String.annotate({ format: "uuid" })
  ).annotateKey({
    description:
      "The id of the channel whose posts, published from now on, it acts on. Give it or `postId`, not both.",
  }),
  comment: Schema.optionalKey(CommentSchema).annotateKey({
    description: `${commentDescription} No comment when left out.`,
  }),
  likes: LikesSchema.annotateKey({ description: likesDescription }),
  postId: Schema.optionalKey(
    Schema.String.annotate({ format: "uuid" })
  ).annotateKey({
    description:
      "The id of the post it acts on, on each of its channels that can carry it. Give it or `channelId`, not both.",
  }),
  repost: Schema.optionalKey(Schema.Boolean).annotateKey({
    description: "Whether it reposts the post. False when left out.",
  }),
})
  .annotate({
    description:
      "A follow-up rule to start, on one post (`postId`) or on a channel's posts (`channelId`), exactly one of them.",
  })
  .check(postOrChannel)
  .annotate({ identifier: "NewFollowUpRule" });

export type NewFollowUpRule = typeof NewFollowUpRuleSchema.Type;

export const FollowUpRuleChangeSchema = Schema.Struct({
  comment: Schema.optionalKey(Schema.NullOr(CommentSchema)).annotateKey({
    description: `${commentDescription} Null takes the comment away.`,
  }),
  likes: Schema.optionalKey(LikesSchema).annotateKey({
    description: likesDescription,
  }),
  paused: Schema.optionalKey(Schema.Boolean).annotateKey({
    description: "True pauses the rule; false sets a paused rule going again.",
  }),
  repost: Schema.optionalKey(Schema.Boolean).annotateKey({
    description: "Whether it reposts the post.",
  }),
}).annotate({
  description:
    "What changes of a follow-up rule. Each field left out stays as it is.",
  identifier: "FollowUpRuleChange",
});

export type FollowUpRuleChange = typeof FollowUpRuleChangeSchema.Type;
