import { Schema } from "effect";

import { InstantSchema } from "./instant.ts";
import { PlatformSchema } from "./platform.ts";
import { postOrChannel } from "./post-or-channel.ts";

// The limits below are the server's (src/engagement/domain/comment-rule.ts
// and src/engagement/domain/reply-text.ts): a test keeps them equal.

/** The most comment rules a workspace keeps active or paused. */
export const maxCommentRulesPerWorkspace = 100;

/** The most keywords a rule listens for. */
export const maxKeywords = 10;

/** The longest keyword, in characters. */
export const maxKeywordLength = 60;

/** The most replies a rule sends a UTC day. */
export const maxRuleRepliesPerDay = 25;

/** The most replies a channel's rules send a UTC day, all together. */
export const maxChannelRepliesPerDay = 100;

/** How many of what a rule looked at its view shows, newest first. */
export const commentRuleMatchesShown = 20;

export const CommentRuleStatusSchema = Schema.Literals([
  "active",
  "paused",
  "ended",
]).annotate({
  description:
    "Where a comment rule stands. `active`: it answers. `paused`: it looks at nothing until it is set going again. `ended`: it answers nothing more and changes no more, and `endedReason` says why.",
  identifier: "CommentRuleStatus",
});

export type CommentRuleStatus = typeof CommentRuleStatusSchema.Type;

export const CommentRuleEndReasonSchema = Schema.Literals([
  "stopped",
  "starterGone",
  "channelGone",
]).annotate({
  description:
    "Why a comment rule ended. `stopped`: a member stopped it. `starterGone`: whoever started it can no longer answer comments. `channelGone`: its channel was disconnected.",
  identifier: "CommentRuleEndReason",
});

export const CommentRuleAbilitySchema = Schema.Literals([
  "available",
  "noApi",
  "notAllowed",
  "unsupported",
  "reconnect",
  "textTooLong",
]).annotate({
  description:
    "Whether a channel can carry a rule's reply. `available`: it can. `noApi`: the platform has no comments Peal reads. `notAllowed`: the platform's rules forbid an app to answer by itself (Bluesky, X, LinkedIn, YouTube). `unsupported`: this server does not read the platform's comments. `reconnect`: the channel must be connected again. `textTooLong`: the reply is longer than the platform takes.",
  identifier: "CommentRuleAbility",
});

export type CommentRuleAbility = typeof CommentRuleAbilitySchema.Type;

export const CommentRulePrivateAbilitySchema = Schema.Literals([
  "available",
  "noApi",
  "unsupported",
  "messagesOff",
  "reconnect",
  "textTooLong",
]).annotate({
  description:
    "Whether a channel can carry a rule's private reply. `available`: it can. `noApi`: the platform has no private replies (all but Instagram and Facebook Pages). `unsupported`: this server does not read the platform's comments or messages. `messagesOff`: the channel's direct messages are off in the workspace; the inbox's messages settings turn them on. `reconnect`: the channel must be connected again for its messages. `textTooLong`: the private text is longer than the platform's messages take.",
  identifier: "CommentRulePrivateAbility",
});

export type CommentRulePrivateAbility =
  typeof CommentRulePrivateAbilitySchema.Type;

export const ChannelCommentRuleSchema = Schema.Struct({
  channelId: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The channel's id.",
  }),
  platform: PlatformSchema.annotateKey({
    description: "The channel's platform.",
  }),
  privateReply: CommentRulePrivateAbilitySchema.annotateKey({
    description:
      "Whether the channel can carry the rule's private reply, whether the rule has one or not.",
  }),
  reply: CommentRuleAbilitySchema.annotateKey({
    description: "Whether the channel can carry the rule's public reply.",
  }),
}).annotate({
  description: "What a channel can carry of a comment rule.",
  identifier: "ChannelCommentRule",
});

export const PlatformCommentRuleReplySchema = Schema.Literals([
  "available",
  "noApi",
  "notAllowed",
  "unsupported",
]).annotate({
  description:
    "Whether a comment rule answers on a platform, on this server, before any channel's own standing. `available`: it does. `noApi` and `notAllowed`: the platform has no comments Peal reads, or its rules forbid an app to answer by itself. `unsupported`: this server does not read the platform's comments.",
  identifier: "PlatformCommentRuleReply",
});

export type PlatformCommentRuleReply =
  typeof PlatformCommentRuleReplySchema.Type;

export const PlatformCommentRulePrivateSchema = Schema.Literals([
  "available",
  "noApi",
  "unsupported",
]).annotate({
  description:
    "Whether a comment rule sends its private message on a platform, on this server, before any channel's own standing. `available`: it does. `noApi`: on every platform but Instagram and Facebook Pages. `unsupported`: this server does not read the platform's comments or messages.",
  identifier: "PlatformCommentRulePrivate",
});

export type PlatformCommentRulePrivate =
  typeof PlatformCommentRulePrivateSchema.Type;

export const PlatformCommentRuleSchema = Schema.Struct({
  platform: PlatformSchema.annotateKey({ description: "The platform." }),
  privateReply: PlatformCommentRulePrivateSchema.annotateKey({
    description: "Whether a rule sends its private reply there.",
  }),
  reply: PlatformCommentRuleReplySchema.annotateKey({
    description: "Whether a rule answers there.",
  }),
}).annotate({
  description:
    "What a comment rule can carry on a platform, on this server, before any channel's own standing. A channel there may still need to be connected again, or, for the private message, its messages turned on, and an Instagram account connected through Meta's unified login sends none.",
  identifier: "PlatformCommentRule",
});

export type PlatformCommentRule = typeof PlatformCommentRuleSchema.Type;

export const CommentRuleOutcomeSchema = Schema.Literals([
  "claimed",
  "replied",
  "samePerson",
  "refused",
]).annotate({
  description:
    "What came of a comment a rule matched. `claimed`: its reply is being made. `replied`: the rule answered it (`replyId`, as the inbox shows it). `samePerson`: the rule answered its author already. `refused`: the inbox refused the reply, and `code` says why.",
  identifier: "CommentRuleOutcome",
});

export const CommentRulePrivateStatusSchema = Schema.Literals([
  "sending",
  "sent",
  "failed",
  "unconfirmed",
]).annotate({
  description:
    "Where a private reply a rule made stands, as the inbox's private replies say it: `sending`, `sent`, `failed` or `unconfirmed`.",
  identifier: "CommentRulePrivateStatus",
});

export const CommentRuleMatchSchema = Schema.Struct({
  code: Schema.NullOr(Schema.String).annotateKey({
    description:
      "The inbox's refusal, by its name, when `outcome` is `refused`. Null otherwise.",
  }),
  commentId: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description:
      "The id of the comment the rule matched, as the inbox shows it.",
  }),
  lookedAt: InstantSchema.annotateKey({
    description: "When the rule looked at the comment, in UTC (ISO 8601).",
  }),
  outcome: CommentRuleOutcomeSchema.annotateKey({
    description: "What came of the comment.",
  }),
  privateCode: Schema.NullOr(Schema.String).annotateKey({
    description:
      "Why the rule made no private reply to a comment it `replied` to. Null otherwise, for a rule without a private reply, and to a reader who may not read private replies.",
  }),
  privateReplyId: Schema.NullOr(
    Schema.String.annotate({ format: "uuid" })
  ).annotateKey({
    description:
      "The id of the private reply the rule made to a comment it `replied` to. Null otherwise, for a rule without a private reply, and to a reader who may not read private replies.",
  }),
  privateStatus: Schema.NullOr(CommentRulePrivateStatusSchema).annotateKey({
    description:
      "Where the private reply stands. Null when none was made, once it is purged, and to a reader who may not read private replies.",
  }),
  replyId: Schema.NullOr(
    Schema.String.annotate({ format: "uuid" })
  ).annotateKey({
    description:
      "The id of the public reply, as the inbox shows it, when `outcome` is `replied`. Null otherwise.",
  }),
}).annotate({
  description:
    "A comment a rule matched, and what came of it. For a rule with a private reply, a comment it `replied` to also has `privateReplyId`, the private reply made, or `privateCode`, why none was: `waiting` for the public reply to be out; `stopped` (the rule was stopped, paused or lost its private text first); `publicReplyFailed`, `publicReplyUnconfirmed` or `publicReplyWithdrawn` (no private reply follows a public one that is not out); the channel's private ability (`messagesOff`, `noApi`, `unsupported`, `reconnect`, `textTooLong`); or the inbox's refusal, by its name (`MissingPermission` when whoever started the rule may no longer send private replies, `PrivateReplyPending` when the comment has one already, `PrivateReplyNotPossible` past the 7 days, `AllowanceReached`, and others). `privateReplyId`, `privateCode` and `privateStatus` are null to a reader who may not read private replies (engagement:readMessages and, for an application, the owner's consent).",
  identifier: "CommentRuleMatch",
});

export const CommentRuleSchema = Schema.Struct({
  channelId: Schema.NullOr(
    Schema.String.annotate({ format: "uuid" })
  ).annotateKey({
    description:
      "The id of the channel whose posts' comments the rule answers. Null for a post's rule.",
  }),
  channels: Schema.Array(ChannelCommentRuleSchema).annotateKey({
    description: "What each channel the rule answers on can carry.",
  }),
  createdAt: InstantSchema.annotateKey({
    description: "When the rule was started, in UTC (ISO 8601).",
  }),
  endedReason: Schema.NullOr(CommentRuleEndReasonSchema).annotateKey({
    description: "Why the rule ended. Null while it is active or paused.",
  }),
  holdsPrivateReply: Schema.Boolean.annotateKey({
    description:
      "Whether the rule holds a private reply, whoever reads it. Changing its keywords or reply, or setting it going again, then needs engagement:message.",
  }),
  id: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The comment rule's id.",
  }),
  keywords: Schema.Array(Schema.String).annotateKey({
    description:
      "The words the rule listens for, as it matches them: lower case, without accents.",
  }),
  matches: Schema.Array(CommentRuleMatchSchema).annotateKey({
    description: `The latest comments the rule matched, newest first, ${String(commentRuleMatchesShown)} at most, with what came of each.`,
  }),
  postId: Schema.NullOr(Schema.String.annotate({ format: "uuid" })).annotateKey(
    {
      description:
        "The id of the post whose comments the rule answers. Null for a channel's rule.",
    }
  ),
  privateReply: Schema.NullOr(Schema.String).annotateKey({
    description:
      "The private message sent to the author of each comment the rule answered in public, once that reply is out, where a channel can carry it. Null when the rule has none, and to a reader who may not read private replies.",
  }),
  reply: Schema.String.annotateKey({
    description: "The public reply the rule sends.",
  }),
  startedBy: Schema.NullOr(
    Schema.String.annotate({ format: "uuid" })
  ).annotateKey({
    description:
      "The user id of the member who started the rule. Null for an API key, and once they left Peal.",
  }),
  status: CommentRuleStatusSchema.annotateKey({
    description: "Where the rule stands.",
  }),
}).annotate({
  description: "A rule that answers comments holding a keyword, by itself.",
  identifier: "CommentRule",
});

export type CommentRule = typeof CommentRuleSchema.Type;

export const CommentRulePageSchema = Schema.Struct({
  items: Schema.Array(CommentRuleSchema).annotateKey({
    description: "The comment rules on this page.",
  }),
  nextCursor: Schema.NullOr(Schema.String).annotateKey({
    description: "Pass it as `cursor` for the next page. Null on the last one.",
  }),
}).annotate({
  description: "A page of the workspace's comment rules.",
  identifier: "CommentRulePage",
});

export type CommentRulePage = typeof CommentRulePageSchema.Type;

const nul = String.fromCodePoint(0);

const ReplySchema = Schema.String.check(
  Schema.isMaxLength(5000),
  Schema.makeFilter(
    (text: string) => !text.includes(nul) && text.isWellFormed(),
    {
      expected: "text without NUL characters or unpaired surrogates",
    }
  )
);

const KeywordsSchema = Schema.Array(
  Schema.String.check(Schema.isMaxLength(maxKeywordLength * 2))
).check(Schema.isMaxLength(maxKeywords * 2));

const keywordsText = `The words the rule listens for: 1 to ${String(maxKeywords)}, each ${String(maxKeywordLength)} characters at most. A comment matches when it holds one as a whole word, whatever its case and accents.`;

export const NewCommentRuleSchema = Schema.Struct({
  channelId: Schema.optionalKey(
    Schema.String.annotate({ format: "uuid" })
  ).annotateKey({
    description:
      "The id of the channel whose posts' comments the rule answers. Give exactly one of `channelId` and `postId`.",
  }),
  keywords: KeywordsSchema.annotateKey({ description: keywordsText }),
  postId: Schema.optionalKey(
    Schema.String.annotate({ format: "uuid" })
  ).annotateKey({
    description:
      "The id of a post that went out, whose comments the rule answers on the channels the post is for. Give exactly one of `channelId` and `postId`.",
  }),
  privateReply: Schema.optionalKey(ReplySchema).annotateKey({
    description:
      "The one private message sent to the author of each comment the rule answers, after its public reply is out: on Instagram and Facebook Pages, within 7 days of the comment, on the channels whose messages are on. Plain text, 5000 characters at most, not empty. Left out, the rule answers in public only.",
  }),
  reply: ReplySchema.annotateKey({
    description:
      "The public reply the rule sends. Plain text, 5000 characters at most, not empty, and no longer than each platform takes.",
  }),
})
  .annotate({
    description:
      "What starts a comment rule: on a post (`postId`) or a channel (`channelId`), one of them. A `privateReply` is the one private message Instagram and Facebook Pages let an account send a commenter, sent after the public reply is out; never alone, never on another platform. It goes to real people by itself: say in it that it is automatic where the law asks.",
  })
  .check(postOrChannel)
  .annotate({ identifier: "NewCommentRule" });

export type NewCommentRule = typeof NewCommentRuleSchema.Type;

export const CommentRuleChangeSchema = Schema.Struct({
  keywords: Schema.optionalKey(KeywordsSchema).annotateKey({
    description: `The rule's new keywords. ${keywordsText}`,
  }),
  paused: Schema.optionalKey(Schema.Boolean).annotateKey({
    description: "`true` pauses the rule; `false` sets it going again.",
  }),
  privateReply: Schema.optionalKey(Schema.NullOr(ReplySchema)).annotateKey({
    description:
      "The rule's new private reply, 5000 characters at most, not empty. Null takes it off.",
  }),
  reply: Schema.optionalKey(ReplySchema).annotateKey({
    description:
      "The rule's new public reply, 5000 characters at most, not empty.",
  }),
}).annotate({
  description:
    "What changes of a comment rule. Each field left out stays as it is.",
  identifier: "CommentRuleChange",
});

export type CommentRuleChange = typeof CommentRuleChangeSchema.Type;

export const CommentRuleRefusalSchema = Schema.Literals([
  "keywords",
  "emptyReply",
  "noChannel",
  "channels",
  "emptyPrivateReply",
  "privateReply",
]).annotate({
  description: `Why a comment rule was refused. \`keywords\`: none, more than ${String(maxKeywords)}, or one longer than ${String(maxKeywordLength)} characters. \`emptyReply\`: the reply is empty. \`noChannel\`: it answers on no channel of the inbox (a post's rule needs a post that went out). \`channels\`: no channel can carry its reply, or it is too long for one that could. \`emptyPrivateReply\`: its private reply is empty. \`privateReply\`: no channel that answers can carry its private reply, or it is too long for one that could.`,
  identifier: "CommentRuleRefusal",
});

export type CommentRuleRefusal = typeof CommentRuleRefusalSchema.Type;
