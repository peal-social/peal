import { Schema } from "effect";

import { ArticleSiteStatusSchema } from "./articles.ts";
import { InstantSchema } from "./instant.ts";
import {
  ChannelPlatformSchema,
  PlatformSchema,
  SitePlatformSchema,
} from "./platform.ts";
import {
  FailureReasonSchema,
  PostOutcomeSchema,
  UnconfirmedReasonSchema,
} from "./posts.ts";

// What Peal sends to webhook endpoints. The server's events
// (src/webhooks/domain/webhook-event.ts) are the source; a test keeps the
// two equal. Public contract: an event type, or a field of one, is added,
// never renamed or removed.

/** The events an endpoint can subscribe to. */
export const SubscribableWebhookEventTypeSchema = Schema.Literals([
  "post.scheduled",
  "post.unscheduled",
  "post.published",
  "post.failed",
  "post.unconfirmed",
  "post.cancelled",
  "post.finished",
  "post.unpublished",
  "post.unpublish_failed",
  "post.edited",
  "post.edit_failed",
  "post.approval_requested",
  "post.approved",
  "post.changes_requested",
  "channel.connected",
  "channel.disconnected",
  "channel.reconnect_needed",
  "channel.disabled",
  "channel.enabled",
  "channel.expiring",
  "media.ready",
  "media.failed",
  "comment.received",
  "comment.replied",
  "review.received",
  "review.replied",
  "message.received",
  "message.sent",
  "boost.started",
  "boost.paused",
  "boost.resumed",
  "boost.stopped",
  "boost.ended",
  "boost.failed",
  "boost.unconfirmed",
  "boost.budget_reached",
  "article.published",
  "article.failed",
]).annotate({
  description: "An event a webhook endpoint can subscribe to.",
  identifier: "SubscribableWebhookEventType",
});

export type SubscribableWebhookEventType =
  typeof SubscribableWebhookEventTypeSchema.Type;

/**
 * Every event Peal sends: those endpoints subscribe to, and `webhook.test`,
 * sent to one endpoint when a member asks, whatever it subscribes to.
 */
export const WebhookEventTypeSchema = Schema.Literals([
  ...SubscribableWebhookEventTypeSchema.literals,
  "webhook.test",
]).annotate({
  description: "An event Peal sends to webhook endpoints.",
  identifier: "WebhookEventType",
});

export type WebhookEventType = typeof WebhookEventTypeSchema.Type;

/** The version of every event's `data` so far. */
export const webhookEventVersion = 1;

// A field that holds one of Peal's ids, a lowercase UUID.
const id = (description: string) =>
  Schema.String.annotate({ format: "uuid" }).annotateKey({ description });

// The `type` of a payload, which tells what its `data` holds.
const eventType = <Type extends string>(type: Type) =>
  Schema.Literal(type).annotateKey({
    description: "The event's type, which says what `data` holds.",
  });

export const WebhookTargetSchema = Schema.Struct({
  channelId: id("The channel's id."),
  platform: Schema.NullOr(PlatformSchema).annotateKey({
    description:
      "The channel's platform. Null once the channel was disconnected.",
  }),
  targetId: id(
    "The id of the post on this channel, as the post's `targets` name it."
  ),
}).annotate({
  description:
    "A post on one of its channels. `platform` is null once the channel was disconnected.",
  identifier: "WebhookTarget",
});

export type WebhookTarget = typeof WebhookTargetSchema.Type;

export const MediaFailureReasonSchema = Schema.Literals([
  // The stored file is not the size, or the type, the upload declared.
  "sizeMismatch",
  "typeMismatch",
  // The probe could not read it, took too long, was served more bytes than
  // Peal stores, or could not run.
  "unreadable",
  "timedOut",
  "tooLarge",
  "toolFailed",
  // A PDF document of more pages than any platform shows.
  "tooManyPages",
  // This server has no probe for the file's kind.
  "unavailable",
]).annotate({
  description:
    "Why a file is not ready. `sizeMismatch`, `typeMismatch`: the stored file is not the size, or the type, the upload declared. `unreadable`, `timedOut`, `tooLarge`, `toolFailed`: the probe could not read it, took too long, was served more bytes than Peal stores, or could not run. `tooManyPages`: a PDF document of more pages than any platform shows. `unavailable`: this server has no probe for the file's kind.",
  identifier: "MediaFailureReason",
});

export type MediaFailureReason = typeof MediaFailureReasonSchema.Type;

export const WebhookReviewPartySchema = Schema.Literals([
  "member",
  "visitor",
  "application",
]).annotate({
  description:
    "Who decided on a post's approval, by kind only. `member`: a member of the workspace; `visitor`: someone without an account who came through a review link; `application`: an application, through the API.",
  identifier: "WebhookReviewParty",
});

export type WebhookReviewParty = typeof WebhookReviewPartySchema.Type;

const workspace = {
  workspaceId: id("The id of the workspace the event happened in."),
};

const post = { ...workspace, postId: id("The post's id.") };

// One post on one channel, in the round it was sent: 1, and one more for
// each repost.
// `parts` says how many parts the post has on the channel (1 for a post
// alone) and how many of them are live, as a post of several parts stops
// at the first that fails or has no confirmed outcome; left out of events
// from before posts had parts.
const postOnChannel = {
  ...post,
  ...WebhookTargetSchema.fields,
  parts: Schema.optionalKey(
    Schema.Struct({
      count: Schema.Int.annotateKey({
        description:
          "How many parts the post has on the channel: 1 for a post alone.",
      }),
      live: Schema.Int.annotateKey({
        description:
          "How many of those parts are live. A post of several parts stops at the first part that fails or has no confirmed outcome.",
      }),
    }).annotate({
      description:
        "How many parts a post has on one channel, and how many of them are live.",
      identifier: "WebhookTargetParts",
    })
  ).annotateKey({
    description:
      "How many parts the post has on the channel, and how many are live. Left out of events from before posts had parts.",
  }),
  round: Schema.Int.annotateKey({
    description:
      "The round the post was sent in: 1, and one more for each repost.",
  }),
};

const channel = {
  ...workspace,
  channelId: id("The channel's id."),
  platform: ChannelPlatformSchema.annotateKey({
    description: "The channel's platform.",
  }),
};

const media = { ...workspace, mediaId: id("The file's id.") };

const article = {
  ...workspace,
  articleId: id("The article's id."),
  channelId: id("The id of the website's channel."),
  platform: Schema.NullOr(SitePlatformSchema).annotateKey({
    description:
      "The website's platform. Null once the channel was disconnected.",
  }),
};

export const WebhookSettledTargetStatusSchema = Schema.Literals([
  "published",
  "failed",
  "unconfirmed",
  "cancelled",
]).annotate({
  description:
    "Where a post ended on one channel, once it has its result there. `published`: it went live; `failed`: it did not go out; `unconfirmed`: whether it went live is not known; `cancelled`: it was taken off the channel before it went out.",
  identifier: "WebhookSettledTargetStatus",
});

export type WebhookSettledTargetStatus =
  typeof WebhookSettledTargetStatusSchema.Type;

export const WebhookFinishedTargetSchema = Schema.Struct({
  ...WebhookTargetSchema.fields,
  failureReason: Schema.NullOr(FailureReasonSchema).annotateKey({
    description:
      "Why the post did not go out on the channel, when it failed. Null otherwise.",
  }),
  permalink: Schema.NullOr(Schema.String).annotateKey({
    description:
      "The post's address on the platform, when it went live and the platform gave one. Null otherwise.",
  }),
  status: WebhookSettledTargetStatusSchema.annotateKey({
    description: "Where the post ended on the channel.",
  }),
}).annotate({
  description: "A post's result on one of its channels.",
  identifier: "WebhookFinishedTarget",
});

export type WebhookFinishedTarget = typeof WebhookFinishedTargetSchema.Type;

// A comment under a post that went live on a channel, by ids.
const comment = {
  ...post,
  channelId: id("The id of the channel the post went live on."),
  commentId: id("The comment's id in Peal's inbox."),
  threadId: id("The id of the inbox thread the comment belongs to."),
};

// A review of a location a channel posts as, by ids: never what it says,
// nor who wrote it, which the receiver reads through the API.
const review = {
  ...workspace,
  channelId: id("The id of the channel that posts as the location."),
  reviewId: id("The review's id in Peal's inbox."),
  threadId: id("The id of the inbox thread the review belongs to."),
};

// A direct message, by ids: never what it says, nor who sent it, which
// the receiver reads through the API.
const directMessage = {
  ...workspace,
  channelId: id("The id of the channel whose account has the conversation."),
  conversationId: id("The conversation's id in Peal's inbox."),
};

// What every payload holds beside its type and data.
const envelope = {
  id: id(
    "The event's id, also sent as the `webhook-id` header. It is the same on every delivery of the event, so a receiver deduplicates on it."
  ),
  sample: Schema.optionalKey(Schema.Literal(true)).annotateKey({
    description:
      "`true` on a made-up event a member sent to try the endpoint with its type. Its ids name nothing: never act on one. Left out of real events.",
  }),
  timestamp: InstantSchema.annotateKey({
    description: "When the event happened, in UTC (ISO 8601).",
  }),
  version: Schema.Literal(webhookEventVersion).annotateKey({
    description: `The version of the event's \`data\`: ${String(webhookEventVersion)} so far.`,
  }),
  workspaceExternalId: Schema.NullOr(Schema.String).annotateKey({
    description:
      "For a workspace a partner owns, the partner's own id for it, as it was when the event happened. Null when the partner gave none, and for any other workspace.",
  }),
};

// What every boost event tells. Never who it is shown to: read the boost
// for that.
const boost = {
  ...post,
  adAccountId: Schema.String.annotateKey({
    description: "The id of the ad account that pays for the boost.",
  }),
  boostId: id("The boost's id."),
  budget: Schema.Struct({
    amount: Schema.Int.annotateKey({
      description: "The budget, in the ad account's minor units.",
    }),
    kind: Schema.Literals(["total", "daily"]).annotateKey({
      description:
        "`total`: the budget is for the whole boost; `daily`: it is spent each day.",
    }),
  }).annotateKey({ description: "The boost's budget." }),
  committed: Schema.Int.annotateKey({
    description:
      "What the boost commits against the monthly ad spend ceiling, in the ad account's minor units.",
  }),
  currency: Schema.String.annotateKey({
    description: "The ad account's currency, which its amounts are in.",
  }),
  endsAt: InstantSchema.annotateKey({
    description: "When the boost ends, in UTC (ISO 8601).",
  }),
  reason: Schema.NullOr(Schema.String).annotateKey({
    description:
      "Why the boost failed, as a boost failure reason, when it failed. Null otherwise.",
  }),
  state: Schema.String.annotateKey({
    description:
      "Where the boost stands, as a boost state (`active`, `paused`).",
  }),
};

const boostPayload = <Type extends string>(type: Type) =>
  Schema.Struct({
    ...envelope,
    data: Schema.Struct(boost).annotateKey({
      description:
        "The boost, the post it promotes, the ad account that pays, its budget, its end and where it stands.",
    }),
    type: eventType(type),
  });

const boostPayloads = [
  boostPayload("boost.started"),
  boostPayload("boost.paused"),
  boostPayload("boost.resumed"),
  boostPayload("boost.stopped"),
  boostPayload("boost.ended"),
  boostPayload("boost.failed"),
  boostPayload("boost.unconfirmed"),
  boostPayload("boost.budget_reached"),
] as const;

// A payload's `data`: what the event tells, by ids.
const data = <Fields extends Schema.Struct.Fields>(
  description: string,
  fields: Fields
) => Schema.Struct(fields).annotateKey({ description });

const permalink = Schema.NullOr(Schema.String).annotateKey({
  description:
    "Its address on the platform, when the platform gave one. Null otherwise.",
});

const failedAt = InstantSchema.annotateKey({
  description: "When it failed, in UTC (ISO 8601).",
});

const changeCode = Schema.String.annotateKey({
  description: "Why it failed, as the change's `code` says it.",
});

const part = Schema.Int.annotateKey({
  description: "The part of the post, counted from 0.",
});

const replyId = id("The reply's id in Peal's inbox.");

const receivedAt = Schema.String.annotateKey({
  description: "When Peal read it, in UTC (ISO 8601).",
});

const repliedAt = Schema.String.annotateKey({
  description: "When the reply went out, in UTC (ISO 8601).",
});

const by = WebhookReviewPartySchema.annotateKey({
  description: "Who decided, by kind only.",
});

/**
 * The body of a webhook request: `type` names what happened, and tells what
 * `data` holds. Ids, states, codes, instants and permalinks, never what a
 * post says or shows: read it through the API.
 */
export const WebhookPayloadSchema = Schema.Union([
  Schema.Struct({
    ...envelope,
    data: data(
      "A post was scheduled, or moved to another time: it goes out at `scheduledAt`, chosen in `timeZone`, on `targets`.",
      {
        ...post,
        scheduledAt: InstantSchema.annotateKey({
          description: "When the post goes out, in UTC (ISO 8601).",
        }),
        targets: Schema.Array(WebhookTargetSchema).annotateKey({
          description: "The channels the post goes out on.",
        }),
        timeZone: Schema.String.annotateKey({
          description:
            "The time zone the time was chosen in, as an IANA name (`Europe/Paris`).",
        }),
      }
    ),
    type: eventType("post.scheduled"),
  }),
  Schema.Struct({
    ...envelope,
    data: data(
      "A scheduled post, or one that waited for an approval, was taken back to draft.",
      post
    ),
    type: eventType("post.unscheduled"),
  }),
  Schema.Struct({
    ...envelope,
    data: data("The post went live on the channel.", {
      ...postOnChannel,
      permalink: Schema.NullOr(Schema.String).annotateKey({
        description:
          "The post's address on the platform, when the platform gave one or the member who confirmed it did. Null otherwise.",
      }),
      publishedAt: InstantSchema.annotateKey({
        description: "When the post went live, in UTC (ISO 8601).",
      }),
    }),
    type: eventType("post.published"),
  }),
  Schema.Struct({
    ...envelope,
    data: data("The post did not go out on the channel.", {
      ...postOnChannel,
      failedAt,
      reason: FailureReasonSchema.annotateKey({
        description: "Why the post did not go out.",
      }),
    }),
    type: eventType("post.failed"),
  }),
  Schema.Struct({
    ...envelope,
    data: data(
      "Whether the post went live on the channel is not known: someone checks the platform, then confirms or reposts it.",
      {
        ...postOnChannel,
        attemptedAt: InstantSchema.annotateKey({
          description: "When Peal tried to post, in UTC (ISO 8601).",
        }),
        reason: UnconfirmedReasonSchema.annotateKey({
          description: "Why Peal cannot tell whether the post went out.",
        }),
      }
    ),
    type: eventType("post.unconfirmed"),
  }),
  Schema.Struct({
    ...envelope,
    data: data(
      "The post was cancelled: `targets` are the channels it will not go out on. A channel taken off a post that still goes out on its others is told alone, and the post stays scheduled there.",
      {
        ...post,
        cancelledAt: InstantSchema.annotateKey({
          description: "When the post was cancelled, in UTC (ISO 8601).",
        }),
        scope: Schema.optionalKey(
          Schema.Literals(["post", "target"])
        ).annotateKey({
          description:
            "What was cancelled. `post`: the post, on the channels it had not reached; `target`: one channel taken off a post that still goes out on its others. Left out of events made before it was told, which are about the post.",
        }),
        targets: Schema.Array(WebhookTargetSchema).annotateKey({
          description: "The channels the post will not go out on.",
        }),
      }
    ),
    type: eventType("post.cancelled"),
  }),
  Schema.Struct({
    ...envelope,
    data: data(
      "Every channel of the post has its result in the latest round: `outcome` is what they add up to. Told again when a repost ends, and when a member's confirmation changes the outcome.",
      {
        ...post,
        finishedAt: InstantSchema.annotateKey({
          description:
            "When the last channel had its result, in UTC (ISO 8601).",
        }),
        outcome: PostOutcomeSchema.annotateKey({
          description: "What the channels' results add up to.",
        }),
        round: Schema.Int.annotateKey({
          description:
            "The round the results are of: 1, and one more for each repost.",
        }),
        targets: Schema.Array(WebhookFinishedTargetSchema).annotateKey({
          description: "The post's result on each of its channels.",
        }),
      }
    ),
    type: eventType("post.finished"),
  }),
  Schema.Struct({
    ...envelope,
    data: data(
      "Peal deleted every part of the post from the channel's platform, at a member's request. The post stays `published` in Peal, and its target has its `removedAt`.",
      {
        ...post,
        ...WebhookTargetSchema.fields,
        alreadyGone: Schema.Boolean.annotateKey({
          description:
            "`true` when the platform no longer had the post, deleted there before.",
        }),
        removedAt: InstantSchema.annotateKey({
          description:
            "When Peal deleted the post from the platform, in UTC (ISO 8601).",
        }),
      }
    ),
    type: eventType("post.unpublished"),
  }),
  Schema.Struct({
    ...envelope,
    data: data(
      "Peal could not delete the post from the channel's platform. The post may still be there, and a member may ask again.",
      {
        ...post,
        ...WebhookTargetSchema.fields,
        code: changeCode,
        failedAt,
      }
    ),
    type: eventType("post.unpublish_failed"),
  }),
  Schema.Struct({
    ...envelope,
    data: data(
      "Peal replaced the text of one part of the post on the channel's platform, at a member's request. That part's text on the channel is the new one in Peal too, and the target has its `editedAt`. The text itself is never sent: read the post.",
      {
        ...post,
        ...WebhookTargetSchema.fields,
        editedAt: InstantSchema.annotateKey({
          description: "When the text was replaced, in UTC (ISO 8601).",
        }),
        part,
      }
    ),
    type: eventType("post.edited"),
  }),
  Schema.Struct({
    ...envelope,
    data: data(
      "Peal could not edit one part of the post on the channel's platform, and Peal's text is unchanged. The post most likely says what it said before; after `unavailable` or `rateLimited` an answer may have been lost, and the platform may show the new text. A member may ask again.",
      {
        ...post,
        ...WebhookTargetSchema.fields,
        code: Schema.String.annotateKey({
          description:
            "Why it failed, as the change's `code` says it: `postGone` when the platform no longer has the post.",
        }),
        failedAt,
        part,
      }
    ),
    type: eventType("post.edit_failed"),
  }),
  Schema.Struct({
    ...envelope,
    data: data(
      "Someone asked for the post to go out, in a workspace that asks for approvals. It waits, and no `post.scheduled` is sent until it is approved.",
      {
        ...post,
        scheduledAt: InstantSchema.annotateKey({
          description: "When the post is asked to go out, in UTC (ISO 8601).",
        }),
      }
    ),
    type: eventType("post.approval_requested"),
  }),
  Schema.Struct({
    ...envelope,
    data: data("The post was approved.", {
      ...post,
      by,
      late: Schema.Boolean.annotateKey({
        description:
          "`true` when the post's time had passed: it is a draft again, and no `post.scheduled` follows.",
      }),
    }),
    type: eventType("post.approved"),
  }),
  Schema.Struct({
    ...envelope,
    data: data(
      "Changes were asked for, and the post is a draft again. What was asked is a comment, read through the API.",
      { ...post, by }
    ),
    type: eventType("post.changes_requested"),
  }),
  Schema.Struct({
    ...envelope,
    data: data(
      "An account was connected, or a channel the workspace had was authorized again.",
      {
        ...channel,
        reconnected: Schema.Boolean.annotateKey({
          description:
            "`true` when a channel the workspace had was authorized again.",
        }),
      }
    ),
    type: eventType("channel.connected"),
  }),
  Schema.Struct({
    ...envelope,
    data: data("A channel was disconnected.", channel),
    type: eventType("channel.disconnected"),
  }),
  Schema.Struct({
    ...envelope,
    data: data(
      "The channel's authorization stopped working: nothing is posted there until someone reconnects it.",
      channel
    ),
    type: eventType("channel.reconnect_needed"),
  }),
  Schema.Struct({
    ...envelope,
    data: data(
      "A member turned the channel off: nothing is posted there until it is turned back on.",
      channel
    ),
    type: eventType("channel.disabled"),
  }),
  Schema.Struct({
    ...envelope,
    data: data("A member turned the channel back on.", channel),
    type: eventType("channel.enabled"),
  }),
  Schema.Struct({
    ...envelope,
    data: data(
      "The channel's authorization cannot be renewed and ends at `expiresAt`: reconnect it before then, or nothing is posted there after. Told once per expiry.",
      {
        ...channel,
        expiresAt: InstantSchema.annotateKey({
          description:
            "When the channel's authorization ends, in UTC (ISO 8601).",
        }),
      }
    ),
    type: eventType("channel.expiring"),
  }),
  Schema.Struct({
    ...envelope,
    data: data("An article went to its website. Never what it says.", {
      ...article,
      permalink: Schema.NullOr(Schema.String).annotateKey({
        description:
          "The article's address on the website, when the site gave one. Null otherwise.",
      }),
      platformPostId: Schema.String.annotateKey({
        description: "The article's id on the website.",
      }),
      publishedAt: InstantSchema.annotateKey({
        description: "When the article went to the website, in UTC (ISO 8601).",
      }),
      siteStatus: ArticleSiteStatusSchema.annotateKey({
        description:
          "What the site made of the article: published, a draft, or scheduled there.",
      }),
    }),
    type: eventType("article.published"),
  }),
  Schema.Struct({
    ...envelope,
    data: data("The article did not go to its website.", {
      ...article,
      code: Schema.NullOr(Schema.String).annotateKey({
        description:
          "The site's own error code, when it gave one. Null otherwise.",
      }),
      failedAt,
      reason: FailureReasonSchema.annotateKey({
        description: "Why the article did not go to the website.",
      }),
    }),
    type: eventType("article.failed"),
  }),
  Schema.Struct({
    ...envelope,
    data: data("The file was probed, and can go in posts.", {
      ...media,
      contentType: Schema.String.annotateKey({
        description: "The file's media type (`image/png`).",
      }),
    }),
    type: eventType("media.ready"),
  }),
  Schema.Struct({
    ...envelope,
    data: data("The file was refused, or could not be probed.", {
      ...media,
      reason: MediaFailureReasonSchema.annotateKey({
        description: "Why the file is not ready.",
      }),
    }),
    type: eventType("media.failed"),
  }),
  Schema.Struct({
    ...envelope,
    data: data(
      "Peal read a comment for the first time under a post that went live. Ids only: what it says and who wrote it are read through the API.",
      { ...comment, receivedAt }
    ),
    type: eventType("comment.received"),
  }),
  Schema.Struct({
    ...envelope,
    data: data(
      "A reply to the comment went out from Peal, as the channel's account.",
      { ...comment, permalink, repliedAt, replyId }
    ),
    type: eventType("comment.replied"),
  }),
  Schema.Struct({
    ...envelope,
    data: data(
      "Peal read a review of a location for the first time. Ids only: its stars, what it says and who wrote it are read through the API.",
      { ...review, receivedAt }
    ),
    type: eventType("review.received"),
  }),
  Schema.Struct({
    ...envelope,
    data: data("A reply to the review went out from Peal, as the location.", {
      ...review,
      repliedAt,
      replyId,
    }),
    type: eventType("review.replied"),
  }),
  Schema.Struct({
    ...envelope,
    data: data(
      "Peal read a direct message someone sent to a channel's account. Ids only: what it says and who sent it are read through the API.",
      {
        ...directMessage,
        messageId: id("The message's id in Peal's inbox."),
        receivedAt,
      }
    ),
    type: eventType("message.received"),
  }),
  Schema.Struct({
    ...envelope,
    data: data(
      "A direct message went out from Peal, as the channel's account.",
      {
        ...directMessage,
        messageId: id("The message's id in Peal's inbox."),
        sentAt: Schema.String.annotateKey({
          description: "When the message went out, in UTC (ISO 8601).",
        }),
      }
    ),
    type: eventType("message.sent"),
  }),
  // A boost of a published post changed: it started, was paused, resumed
  // or stopped by a member, ended, failed, could not be confirmed, or
  // used its whole budget.
  ...boostPayloads,
  Schema.Struct({
    ...envelope,
    data: data("A member asked for a test event on the endpoint.", {
      ...workspace,
      endpointId: id("The id of the endpoint the test was sent to."),
    }),
    type: eventType("webhook.test"),
  }),
]).annotate({ identifier: "WebhookPayload" });

export type WebhookPayload = typeof WebhookPayloadSchema.Type;
