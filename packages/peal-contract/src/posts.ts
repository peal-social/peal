import { Schema } from "effect";
import {
  HttpApiEndpoint,
  HttpApiError,
  HttpApiGroup,
  HttpApiSchema,
  OpenApi,
} from "effect/http-api";

import { Authentication } from "./authentication.ts";
import { ChannelSetNotFound } from "./channel-set-not-found.ts";
import {
  ChannelSetReferencesSchema,
  PostWarningSchema,
} from "./channel-sets.ts";
import { docsLink } from "./docs-link.ts";
import { DuplicatePost, duplicateWindowHours } from "./duplicate-post.ts";
import { Forbidden } from "./forbidden.ts";
import { IdempotencyKeyReused } from "./idempotency-key-reused.ts";
import { ImportUnreadable } from "./import-unreadable.ts";
import { InstantSchema } from "./instant.ts";
import { InvalidTimeRange } from "./invalid-time-range.ts";
import { InvalidTimeZone } from "./invalid-time-zone.ts";
import { LastTargetLeft } from "./last-target-left.ts";
import {
  LivePostChangeSchema,
  LivePostChangesSchema,
  LivePostEditSchema,
  PostUnpublishSchema,
} from "./live-post-changes.ts";
import { LivePostNotChangeable } from "./live-post-not-changeable.ts";
import { PlanLimitReached } from "./plan-limit-reached.ts";
import { PlatformSchema } from "./platform.ts";
import { PollSchema } from "./poll.ts";
import {
  ImportCellProblemSchema,
  maxBulkPosts,
  maxImportLength,
  maxImportRows,
  PostRefusalSchema,
} from "./post-batches.ts";
import { PostContentInvalid } from "./post-content-invalid.ts";
import { PostNotFound } from "./post-not-found.ts";
import { PostStatusConflict } from "./post-status-conflict.ts";
import { PostStatusSchema } from "./post-status.ts";
import { PostTargetStatusSchema } from "./post-target-status.ts";
import {
  maxAltTextLength,
  maxFollowUps,
  maxMediaPerPost,
  maxPartDelaySeconds,
  maxPostTextLength,
} from "./post-text.ts";
import { PostValidationSchema } from "./post-validation.ts";
import { QueueHasNoRoom } from "./queue-has-no-room.ts";
import { QueueNotFound } from "./queue-not-found.ts";
import { queueHorizonDays } from "./queues.ts";
import { ScheduleInPast } from "./schedule-in-past.ts";
import { SignatureNotFound } from "./signature-not-found.ts";
import { maxTagsPerPost, PostTagIdsSchema } from "./tags.ts";
import { ChannelOptionsSchema, TargetOptionsSchema } from "./target-options.ts";
import type { ChannelOptions } from "./target-options.ts";
import { TargetStatusConflict } from "./target-status-conflict.ts";
import { UnknownChannels } from "./unknown-channels.ts";
import { UnknownMedia } from "./unknown-media.ts";
import { UnknownTags } from "./unknown-tags.ts";
import { WorkspaceAccess } from "./workspace-access.ts";
import { workspaceHeaders } from "./workspace-header.ts";

const uniqueBy = <A>(key: (item: A) => string, expected: string) =>
  Schema.makeFilter(
    (items: readonly A[]) => new Set(items.map(key)).size === items.length,
    { expected }
  );

const nul = String.fromCodePoint(0);

// Postgres keeps no NUL character in text, and no platform publishes one;
// it keeps an unpaired surrogate (half an emoji a client cut) as U+FFFD,
// so the post would say other than what was sent.
const isWithoutNul = Schema.makeFilter(
  (text: string) => !text.includes(nul) && text.isWellFormed(),
  {
    expected: "text without NUL characters or unpaired surrogates",
  }
);

const PostTextSchema = Schema.String.check(
  Schema.isMaxLength(maxPostTextLength),
  isWithoutNul
);

// Peal's own ids (posts, targets, channels, media, queues...) are UUIDs.
const UuidSchema = Schema.String.annotate({ format: "uuid" });

const channelIdDescription = "The channel's id, as `channels.list` answers it.";

export const MediaAttachmentSchema = Schema.Struct({
  altText: Schema.String.check(
    Schema.isMaxLength(maxAltTextLength),
    isWithoutNul
  ).annotateKey({
    description: `The text that describes the file to people who cannot see it, ${String(maxAltTextLength)} characters at most. Empty when it has none. Each platform's own limit is checked when the post is scheduled.`,
  }),
  mediaId: UuidSchema.annotateKey({
    description:
      "The id of a file of the workspace's media library, as `media.list` answers it.",
  }),
}).annotate({
  description:
    "An image or a video of the workspace's media library, shown with the post.",
  identifier: "MediaAttachment",
});

export type MediaAttachment = typeof MediaAttachmentSchema.Type;

// The media one part shows, in order: each file once.
const PartMediaSchema = Schema.Array(MediaAttachmentSchema).check(
  Schema.isMaxLength(maxMediaPerPost),
  uniqueBy(
    (attachment: MediaAttachment) => attachment.mediaId,
    "each media attached once"
  )
);

export const TextOverrideSchema = Schema.Struct({
  channelId: UuidSchema.annotateKey({
    description: `${channelIdDescription} The post must go to it.`,
  }),
  media: Schema.optionalKey(PartMediaSchema).annotateKey({
    description: `The images and videos the part shows on this channel instead of its own, in order, ${String(maxMediaPerPost)} at most, each file once. An empty list shows none there. Left out, the channel shows the part's own media, and Peal answers it only on an override that gives some.`,
  }),
  text: PostTextSchema.check(Schema.isNonEmpty()).annotateKey({
    description: `The text the part has on this channel, ${String(maxPostTextLength)} characters at most, never empty. To give a channel media alone, send the post's text here: it then stays the channel's text when the post's text changes.`,
  }),
}).annotate({
  description:
    "What a part of a post has on one of its channels instead of its own: its text there and, when `media` is given, the files it shows there. Each channel is checked on the media it receives.",
  identifier: "TextOverride",
});

export type TextOverride = typeof TextOverrideSchema.Type;

// The text one part has instead on some channels.
const PartOverridesSchema = Schema.Array(TextOverrideSchema).check(
  uniqueBy(
    (override: TextOverride) => override.channelId,
    "one text per channel"
  )
);

const mediaDescription = `The images and videos it shows, in order, ${String(maxMediaPerPost)} at most, each file once.`;

const overridesDescription =
  "The text, and optionally the media, it has instead on some of its channels, one override per channel at most.";

const textDescription = `Its text, ${String(maxPostTextLength)} characters at most: plain text, with mentions and hashtags written as text. Each platform's own limit is checked when the post is scheduled.`;

export const PostPartSchema = Schema.Struct({
  delaySeconds: Schema.Int.check(
    Schema.isBetween({ maximum: maxPartDelaySeconds, minimum: 0 })
  ).annotateKey({
    description: `How many seconds it waits after the part before it went out, from 0 (at once) to ${String(maxPartDelaySeconds)} (a day).`,
  }),
  media: PartMediaSchema.annotateKey({ description: mediaDescription }),
  overrides: PartOverridesSchema.annotateKey({
    description: overridesDescription,
  }),
  text: PostTextSchema.annotateKey({ description: textDescription }),
}).annotate({
  description:
    "A part of a post that follows its first. On a platform with threads it goes out as a reply to the part before it; on one that takes comments, as a comment under the post (`followUps` in the platform's capabilities).",
  identifier: "PostPart",
});

export type PostPart = typeof PostPartSchema.Type;

export const PostContentSchema = Schema.Struct({
  followUps: Schema.optionalKey(
    Schema.Array(PostPartSchema).check(Schema.isMaxLength(maxFollowUps))
  ).annotateKey({
    description: `The parts after the first, in order, ${String(maxFollowUps)} at most: a thread or comments, depending on the platform. Left out, there are none; Peal always answers it. A post with parts is refused when it is scheduled on a platform that takes a post alone (\`tooManyParts\`). On Facebook Pages, Instagram, LinkedIn pages and YouTube, the one part after the first is a first comment, which the account posts under its post once it is live.`,
  }),
  media: PartMediaSchema.annotateKey({ description: mediaDescription }),
  overrides: PartOverridesSchema.annotateKey({
    description: overridesDescription,
  }),
  poll: Schema.optionalKey(Schema.NullOr(PollSchema)).annotateKey({
    description:
      "A poll asked with the first part, on the platforms that take one. Left out or null, there is none; Peal answers it only on a post that has one.",
  }),
  text: PostTextSchema.annotateKey({ description: textDescription }),
}).annotate({
  description:
    "What a post says: its first part (text, media and the text it has instead on some channels), which is all of most posts, then the parts that follow it and a poll, if any.",
  identifier: "PostContent",
});

export type PostContent = typeof PostContentSchema.Type;

export const PostOutcomeSchema = Schema.Literals([
  "published",
  "partiallyPublished",
  "unconfirmed",
  "failed",
  "cancelled",
]).annotate({
  description:
    "How a post ended across its channels, once it finished. `published`: every channel has it whole. `partiallyPublished`: some channels have it, or a channel has some of its parts only. `unconfirmed`: a channel may have it live, and someone must check (`posts.confirm`). `failed`: no channel published it. `cancelled`: every channel was cancelled before it went out.",
  identifier: "PostOutcome",
});

export type PostOutcome = typeof PostOutcomeSchema.Type;

export const FailureReasonSchema = Schema.Literals([
  "contentRejected",
  "channelDisconnected",
  "channelDisabled",
  "mediaRemoved",
  "mediaRejected",
  "missed",
  "notPublished",
  "rateLimited",
  "tokenExpired",
  "unavailable",
  "appNotAudited",
  "quotaExceeded",
  "appBillingLimit",
  "planLimit",
  "partsNotSent",
  "repliesNotAllowed",
  "paymentMethodRequired",
  "xCeilingReached",
  "paymentFailed",
  "perAccountPricingRequired",
  "xThreadCut",
  "forumThreadNameRequired",
  "chatMigrated",
  "cannotPost",
]).annotate({
  description:
    "Why a post did not go out on a channel. `contentRejected`: the platform refused its text or format. `mediaRejected`: the platform refused an image or a video. `channelDisconnected`, `channelDisabled`: the channel was disconnected or turned off before it went out. `mediaRemoved`: one of its files was deleted, or is no longer ready, before it went out. `missed`: Peal was down at its time, and it was too late to send when Peal came back. `notPublished`: a member checked an unconfirmed post and found it missing. `rateLimited`: the platform kept limiting Peal until it gave up. `quotaExceeded`: a daily allowance of uploads stayed spent. `tokenExpired`: the platform refused the account's token; reconnect the channel. `unavailable`: the platform could not be reached. `appNotAudited`: the platform takes only some posts from the server's app until it approves it (TikTok takes only private posts, from private accounts). `appBillingLimit`: the platform refuses the server's app until its operator pays for it (X, once the app's credits or spending cap are used up). `planLimit`: the workspace's plan had no room for it when it was due. On a server that bills X's posts to the billing account at X's rates, nothing was sent for `paymentMethodRequired` (no payment method), `paymentFailed` (the last payment failed), `perAccountPricingRequired` (a plan from before per-account pricing) and `xCeilingReached` (the account's monthly ceiling for X); `xThreadCut`: a thread was cut at a later part that could not be billed, its first parts live. `partsNotSent`: some parts are live, and Peal has no post to send the rest under. `repliesNotAllowed`: the platform does not let the server's app post the later parts as replies (X). `forumThreadNameRequired`: the channel is a forum whose posts need a title (Discord). `chatMigrated`: the chat moved to a new id (Telegram); connect it again. `cannotPost`: the app may not post in the chat's channel (Slack). Nothing was sent for `channelDisconnected`, `channelDisabled`, `mediaRemoved`, `missed`, `unavailable`, `appNotAudited`, `appBillingLimit` and `planLimit`. New reasons may be added.",
  identifier: "FailureReason",
});

export type FailureReason = typeof FailureReasonSchema.Type;

export const UnconfirmedReasonSchema = Schema.Literals([
  "noResponse",
  "unreadableResponse",
  "interrupted",
  "adapterFailure",
  "stillProcessing",
  "searchRefused",
  "severalOnSite",
]).annotate({
  description:
    "Why Peal cannot tell whether an unconfirmed post went out. `noResponse`: no answer came. `unreadableResponse`: the answer could not be read. `interrupted`: the server stopped during the call. `adapterFailure`: Peal's own code failed during it. `stillProcessing`: the platform took the post and was still processing it when Peal stopped checking. `searchRefused`: the site refused Peal's search for a post an earlier call may have made (an article). `severalOnSite`: the site holds more than one post the call may have made, which no one can tell apart.",
  identifier: "UnconfirmedReason",
});

export type UnconfirmedReason = typeof UnconfirmedReasonSchema.Type;

export const LivePartSchema = Schema.Struct({
  index: Schema.Int.annotateKey({
    description: "The part's place in the post, from 0 (the first part).",
  }),
  permalink: Schema.NullOr(Schema.String).annotateKey({
    description:
      "The part's address on the platform. Null when the platform gave none, or a member confirmed the part by hand without one.",
  }),
  platformPostId: Schema.NullOr(Schema.String).annotateKey({
    description:
      "The platform's id for the part. Null when Peal does not know it, as for a part a member confirmed by hand.",
  }),
  publishedAt: InstantSchema.annotateKey({
    description: "When the part went out, in UTC (ISO 8601).",
  }),
}).annotate({
  description: "A part of a post that is live on a channel.",
  identifier: "LivePart",
});

export type LivePart = typeof LivePartSchema.Type;

export const TargetPartsSchema = Schema.Struct({
  count: Schema.Int.annotateKey({
    description:
      "How many parts the post has on the channel: 1 for a post alone.",
  }),
  live: Schema.Array(LivePartSchema).annotateKey({
    description:
      "The parts that are live on the channel, in order. On a target that is not published, the part that stopped is the one after the last live.",
  }),
}).annotate({
  description:
    "Where a post's parts are on a channel. Parts go out in order, and nothing is sent after one that failed, was cancelled or has no confirmed outcome. A repost sends from the part that stopped, never one that is live; a target failed as `partsNotSent` takes none.",
  identifier: "TargetParts",
});

export type TargetParts = typeof TargetPartsSchema.Type;

export const PostTargetSchema = Schema.Struct({
  channelId: UuidSchema.annotateKey({ description: channelIdDescription }),
  dropped: Schema.optionalKey(Schema.Boolean).annotateKey({
    description:
      "True when someone took the channel off the post before it went out (`posts.removeTarget`): the target is `cancelled`, and the post goes out on its other channels. Left out otherwise.",
  }),
  editedAt: Schema.NullOr(InstantSchema).annotateKey({
    description:
      "When Peal last replaced the text of one of its parts on the platform, at someone's request (`posts.editTarget`), in UTC (ISO 8601). Null until then.",
  }),
  failureReason: Schema.NullOr(FailureReasonSchema).annotateKey({
    description: "Why it failed. Null unless its status is `failed`.",
  }),
  id: UuidSchema.annotateKey({ description: "The target's id." }),
  keptPrivate: Schema.optionalKey(Schema.Boolean).annotateKey({
    description:
      "True when it went live private on the platform, although asked to show it to more people (YouTube). Left out otherwise.",
  }),
  options: Schema.NullOr(TargetOptionsSchema).annotateKey({
    description:
      "What the post says that only the channel's platform knows, such as a YouTube title. Null on platforms that take none, or while a draft has none yet.",
  }),
  parts: TargetPartsSchema.annotateKey({
    description: "Its parts on the channel, and those that are live.",
  }),
  partsLeftOut: Schema.optionalKey(Schema.Boolean).annotateKey({
    description:
      "True when a member published it without the parts that did not go out after its first, such as a first comment (`posts.leaveOutRest`): it is the parts in `parts.live`. Left out otherwise.",
  }),
  permalink: Schema.NullOr(Schema.String).annotateKey({
    description:
      "Its address on the platform, its first part's, once the target is published. Null when neither the platform nor the member who confirmed it gave one.",
  }),
  publishedAt: Schema.NullOr(InstantSchema).annotateKey({
    description: "When it went live, in UTC (ISO 8601). Null until it has.",
  }),
  removedAt: Schema.NullOr(InstantSchema).annotateKey({
    description:
      "When Peal deleted every part of it from the platform, at someone's request (`posts.unpublishTarget`), in UTC (ISO 8601). The target stays `published`, as it did go out, and keeps its permalink as a record. Null while it is there.",
  }),
  round: Schema.Int.annotateKey({
    description: "How many times it was sent: 1, and one more for each repost.",
  }),
  status: PostTargetStatusSchema.annotateKey({
    description: "Where the post is on this channel.",
  }),
  thumbnailNotSet: Schema.optionalKey(Schema.Boolean).annotateKey({
    description:
      "True when it went live without the thumbnail its options named, because the channel may not set custom thumbnails or the platform refused the image (YouTube). Left out otherwise.",
  }),
  unconfirmedReason: Schema.NullOr(UnconfirmedReasonSchema).annotateKey({
    description:
      "Why Peal cannot tell whether it went out. Null unless its status is `unconfirmed`.",
  }),
}).annotate({
  description:
    "A post on one of its channels, called a target: its status there, its parts, and how it went.",
  identifier: "PostTarget",
});

export type PostTarget = typeof PostTargetSchema.Type;

const timeZoneDescription =
  "The IANA time zone the time was chosen in, such as `Europe/Paris`, which calendars show the post in. An offset such as `+01:00` is refused.";

export const PostScheduleSchema = Schema.Struct({
  at: InstantSchema.annotateKey({
    description:
      "When the post goes out, in UTC (ISO 8601). Sent to move a post, a time less than a minute ago publishes now.",
  }),
  timeZone: Schema.String.annotateKey({ description: timeZoneDescription }),
}).annotate({
  description:
    "When a post goes out: the instant, and the IANA time zone it was chosen in.",
  identifier: "PostSchedule",
});

export type PostSchedule = typeof PostScheduleSchema.Type;

export const PostOriginViaSchema = Schema.Literals([
  "web",
  "apiKey",
  "application",
]).annotate({
  description:
    "How whoever created or scheduled a post reached Peal. `web`: the web app. `apiKey`: an API key of the workspace. `application`: an OAuth application acting for a member, such as the command line or an MCP client.",
  identifier: "PostOriginVia",
});

export type PostOriginVia = typeof PostOriginViaSchema.Type;

export const PostOriginSchema = Schema.Struct({
  id: Schema.NullOr(Schema.String).annotateKey({
    description:
      "The API key's id (`apiKey`) or the OAuth client's (`application`). Null for `web`.",
  }),
  name: Schema.NullOr(Schema.String).annotateKey({
    description:
      "What the key or the application was called at the time. Null when it had no name, and for `web`.",
  }),
  via: PostOriginViaSchema.annotateKey({
    description: "What the request came through.",
  }),
}).annotate({
  description:
    "How a post was created or scheduled: through what, and which one.",
  identifier: "PostOrigin",
});

export type PostOrigin = typeof PostOriginSchema.Type;

export const PostSchema = Schema.Struct({
  authorId: Schema.NullOr(UuidSchema).annotateKey({
    description: "The id of the user who created it. Null when an API key did.",
  }),
  content: PostContentSchema.annotateKey({ description: "What it says." }),
  createdVia: Schema.NullOr(PostOriginSchema).annotateKey({
    description:
      "How it was created. Null on a post from before Peal kept this.",
  }),
  id: UuidSchema.annotateKey({ description: "The post's id." }),
  occurrence: Schema.NullOr(Schema.Int).annotateKey({
    description:
      "Its place among the posts of the recycling rule that made it, the source post being the first. Null unless a recycling rule made it.",
  }),
  outcome: Schema.NullOr(PostOutcomeSchema).annotateKey({
    description: "How it ended. Null until its status is `finished`.",
  }),
  queueId: Schema.NullOr(UuidSchema).annotateKey({
    description:
      "The id of the queue that gave it its time. Null for a time chosen by hand, and once that queue is deleted. A post moved by hand keeps it, and holds the queue's slot only while it is on that slot's instant.",
  }),
  recyclingId: Schema.NullOr(UuidSchema).annotateKey({
    description:
      "The id of the recycling rule that made it. Null for any other post.",
  }),
  schedule: Schema.NullOr(PostScheduleSchema).annotateKey({
    description:
      "When it goes out. Null on a draft. A cancelled post keeps the time it had.",
  }),
  scheduledBy: Schema.NullOr(UuidSchema).annotateKey({
    description:
      "The id of the user who last scheduled or moved it. Null on a draft, when an API key did, or on a post from before Peal kept this.",
  }),
  scheduledVia: Schema.NullOr(PostOriginSchema).annotateKey({
    description:
      "How it was last scheduled or moved. Null on a draft, or on a post from before Peal kept this.",
  }),
  shortenLinks: Schema.Boolean.annotateKey({
    description:
      "Whether its links go out shortened, where the server has short links: as its request said, or else the workspace's default when it was made.",
  }),
  status: PostStatusSchema.annotateKey({
    description: "Where the post is in its life.",
  }),
  tagIds: Schema.Array(UuidSchema).annotateKey({
    description:
      "The ids of the workspace's tags it is filed under, as `posts.tags.list` answers them.",
  }),
  targets: Schema.Array(PostTargetSchema).annotateKey({
    description: "One per channel it goes to, oldest first.",
  }),
  warnings: Schema.optionalKey(Schema.Array(PostWarningSchema)).annotateKey({
    description:
      "What the request that made it should know of, on that request's answer only, such as channels of a set it named that are no longer connected, which the post was made without. Left out when there is nothing to say.",
  }),
}).annotate({
  description:
    "A post of the workspace: what it says, when it goes out, and where it stands on each of its channels.",
  identifier: "Post",
});

export type Post = typeof PostSchema.Type;

const channelSetsDescription =
  "The channel sets it goes to as well, each named by its id or its name, whatever its case: their connected channels, with the options each set keeps for them where the post gives none.";

const defaultSignaturesDescription =
  "True to put each channel's default signature under its text: the workspace's under the post's text, and a platform's or a channel's own under the text that channel has instead. A signature is never added under a text that already ends with it.";

const optionsDescription =
  "The options it has on some of its channels, whose platform takes them, once per channel. A channel it gives none on takes the channel's default options.";

const signatureIdDescription =
  "The id of a signature of the workspace to put under its text on every channel, as `posts.signatures.list` answers it.";

const shortenLinksRule =
  "True to send its links shortened, where the server has short links (`links.status`): each link written with http:// or https:// and longer than a short address goes out as one, per channel. The text kept stays as written; Pinterest, Instagram and TikTok get links as written, as does a link to a channel's own platform, and an edit of a live post sends the text as written. False sends them as written.";

const tagIdsDescription = `The ids of the workspace's tags to file it under, ${String(maxTagsPerPost)} at most, each once.`;

const optionsOnce = Schema.Array(ChannelOptionsSchema).check(
  uniqueBy(
    (chosen: ChannelOptions) => chosen.channelId,
    "options for each channel once"
  )
);

export const PostDraftSchema = Schema.Struct({
  channelIds: Schema.Array(UuidSchema).annotateKey({
    description:
      "The ids of the channels it is for so far, as `channels.list` answers them. May be empty.",
  }),
  channelSets: Schema.optionalKey(ChannelSetReferencesSchema).annotateKey({
    description: channelSetsDescription,
  }),
  content: PostContentSchema.annotateKey({ description: "What it says." }),
  defaultSignatures: Schema.optionalKey(Schema.Boolean).annotateKey({
    description: defaultSignaturesDescription,
  }),
  options: Schema.optionalKey(optionsOnce).annotateKey({
    description: `${optionsDescription} Left out, none: an update replaces them all.`,
  }),
  shortenLinks: Schema.optionalKey(Schema.Boolean).annotateKey({
    description: `${shortenLinksRule} Left out, a new draft takes the workspace's default (\`byDefault\`) when it is made, and keeps it; an update keeps the draft's own.`,
  }),
  signatureId: Schema.optionalKey(UuidSchema).annotateKey({
    description: signatureIdDescription,
  }),
  tagIds: Schema.optionalKey(PostTagIdsSchema).annotateKey({
    description: `${tagIdsDescription} Left out, a new draft has none and an update keeps those the draft has.`,
  }),
}).annotate({
  description:
    "A draft as a member writes it: what it says, the channels it is for so far, and the options it has on some of them. Its text, media and options are checked against each platform's rules when it is scheduled.",
  identifier: "PostDraft",
});

export type PostDraft = typeof PostDraftSchema.Type;

export const PostTagsSchema = Schema.Struct({
  tagIds: PostTagIdsSchema.annotateKey({
    description: `${tagIdsDescription} An empty list takes them all off.`,
  }),
}).annotate({
  description: "The tags to file a post under, instead of those it has.",
  identifier: "PostTags",
});

export type PostTags = typeof PostTagsSchema.Type;

export const SchedulePostSchema = Schema.Struct({
  at: InstantSchema.annotateKey({
    description:
      "When the post goes out, in UTC (ISO 8601). A time less than a minute ago publishes now.",
  }),
  channelIds: Schema.NonEmptyArray(UuidSchema).annotateKey({
    description:
      "The ids of the channels it goes to, one at least, as `channels.list` answers them.",
  }),
  timeZone: Schema.String.annotateKey({ description: timeZoneDescription }),
}).annotate({
  description: "The time and the channels to schedule a draft on.",
  identifier: "SchedulePost",
});

export type SchedulePost = typeof SchedulePostSchema.Type;

export const PostTimingSchema = Schema.Union([
  Schema.TaggedStruct("now", {
    timeZone: Schema.optionalKey(Schema.String).annotateKey({
      description: `${timeZoneDescription} Left out, UTC.`,
    }),
  }),
  Schema.TaggedStruct("at", {
    at: InstantSchema.annotateKey({
      description:
        "When the post goes out, in UTC (ISO 8601). A time less than a minute ago publishes now.",
    }),
    timeZone: Schema.String.annotateKey({ description: timeZoneDescription }),
  }),
  Schema.TaggedStruct("queue", {
    queueId: Schema.optionalKey(UuidSchema).annotateKey({
      description:
        "The id of the queue, as `automations.queues.list` answers it. Left out, the workspace's default queue.",
    }),
  }),
]).annotate({
  description:
    "When a new post goes out: `now`, `at` an instant, or on the next free slot of a `queue`. It keeps the IANA time zone it was chosen in: for `queue`, the queue's own.",
  identifier: "PostTiming",
});

export type PostTiming = typeof PostTimingSchema.Type;

export const QueuePostSchema = Schema.Struct({
  channelIds: Schema.optionalKey(Schema.NonEmptyArray(UuidSchema)).annotateKey({
    description:
      "The ids of the channels a draft goes to, one at least. Left out, the draft's own channels or, when it has none, the queue's and its channel set's. A scheduled post keeps its channels.",
  }),
  queueId: Schema.optionalKey(UuidSchema).annotateKey({
    description:
      "The id of the queue, as `automations.queues.list` answers it. Left out, the workspace's default queue.",
  }),
}).annotate({
  description: "A post to put on the next free slot of a queue.",
  identifier: "QueuePost",
});

export type QueuePost = typeof QueuePostSchema.Type;

const allowDuplicateDescription = `True to let the same content go to a channel that already has it from another post less than ${String(duplicateWindowHours)} hours from its time. Left out or false, that is refused (DuplicatePost).`;

export const NewPostSchema = Schema.Struct({
  allowDuplicate: Schema.optionalKey(Schema.Boolean).annotateKey({
    description: allowDuplicateDescription,
  }),
  channelIds: Schema.Array(UuidSchema).annotateKey({
    description:
      "The ids of the channels it goes to, as `channels.list` answers them. One at least, unless `channelSets` names some, or `when` adds it to a queue, whose channels it then goes to.",
  }),
  channelSets: Schema.optionalKey(ChannelSetReferencesSchema).annotateKey({
    description: channelSetsDescription,
  }),
  content: PostContentSchema.annotateKey({ description: "What it says." }),
  defaultSignatures: Schema.optionalKey(Schema.Boolean).annotateKey({
    description: defaultSignaturesDescription,
  }),
  options: Schema.optionalKey(optionsOnce).annotateKey({
    description: optionsDescription,
  }),
  shortenLinks: Schema.optionalKey(Schema.Boolean).annotateKey({
    description: `${shortenLinksRule} Left out, the post takes the workspace's default (\`byDefault\`) when it is made, and keeps it.`,
  }),
  signatureId: Schema.optionalKey(UuidSchema).annotateKey({
    description: signatureIdDescription,
  }),
  tagIds: Schema.optionalKey(PostTagIdsSchema).annotateKey({
    description: `${tagIdsDescription} Left out, none.`,
  }),
  when: PostTimingSchema.annotateKey({ description: "When it goes out." }),
}).annotate({
  description:
    "A post to create and send in one call: what it says, the channels it goes to, the options it has on those whose platform takes them, and when it goes out.",
  identifier: "NewPost",
});

export type NewPost = typeof NewPostSchema.Type;

export const PostToValidateSchema = Schema.Struct({
  allowDuplicate: Schema.optionalKey(Schema.Boolean).annotateKey({
    description: allowDuplicateDescription,
  }),
  channelIds: Schema.Array(UuidSchema).annotateKey({
    description:
      "The ids of the channels it goes to, as `channels.list` answers them.",
  }),
  channelSets: Schema.optionalKey(ChannelSetReferencesSchema).annotateKey({
    description: channelSetsDescription,
  }),
  content: PostContentSchema.annotateKey({ description: "What it says." }),
  defaultSignatures: Schema.optionalKey(Schema.Boolean).annotateKey({
    description: defaultSignaturesDescription,
  }),
  options: Schema.optionalKey(optionsOnce).annotateKey({
    description: optionsDescription,
  }),
  shortenLinks: Schema.optionalKey(Schema.Boolean).annotateKey({
    description:
      "As `posts.create` takes it. The check counts the text as written, which a short address never makes longer.",
  }),
  signatureId: Schema.optionalKey(UuidSchema).annotateKey({
    description: signatureIdDescription,
  }),
  when: Schema.optionalKey(PostTimingSchema).annotateKey({
    description:
      "When it would go out. Left out, as for a draft, neither the time nor the plan's room is checked.",
  }),
}).annotate({
  description:
    "A post to check without making it: what `posts.create` takes, or a draft, whose `when` is left out.",
  identifier: "PostToValidate",
});

export type PostToValidate = typeof PostToValidateSchema.Type;

/** The longest `Idempotency-Key` Peal takes. */
export const maxIdempotencyKeyLength = 255;

/** How long Peal remembers an `Idempotency-Key`, in hours. */
export const idempotencyKeyLifetimeHours = 24;

export const BulkPostSchema = Schema.Struct({
  ...NewPostSchema.fields,
  idempotencyKey: Schema.optionalKey(
    Schema.String.check(
      Schema.isBetweenLength(1, maxIdempotencyKeyLength),
      isWithoutNul
    )
  ).annotateKey({
    description: `An idempotency key for this item alone, 1 to ${String(maxIdempotencyKeyLength)} characters, used instead of the request's \`Idempotency-Key\` header for it.`,
  }),
}).annotate({
  description:
    "One post of a bulk request: what `posts.create` takes, and an idempotency key of its own, if it has one.",
  identifier: "BulkPost",
});

export type BulkPost = typeof BulkPostSchema.Type;

export const BulkPostsSchema = Schema.Struct({
  posts: Schema.Array(BulkPostSchema)
    .check(Schema.isMinLength(1), Schema.isMaxLength(maxBulkPosts))
    .annotateKey({
      description: `The posts to create, 1 to ${String(maxBulkPosts)}, taken in order.`,
    }),
}).annotate({
  description: "Posts to create and send in one request.",
  identifier: "BulkPosts",
});

export type BulkPosts = typeof BulkPostsSchema.Type;

const indexDescription = "The post's place in the request, from 0.";

const replayedDescription =
  "True when its idempotency key answered a post an earlier request made, as that post now stands.";

export const BulkPostResultSchema = Schema.Union([
  Schema.TaggedStruct("created", {
    index: Schema.Int.annotateKey({ description: indexDescription }),
    post: PostSchema.annotateKey({ description: "The post made." }),
    replayed: Schema.Boolean.annotateKey({ description: replayedDescription }),
  }),
  Schema.TaggedStruct("refused", {
    index: Schema.Int.annotateKey({ description: indexDescription }),
    refusal: PostRefusalSchema.annotateKey({
      description: "What `posts.create` would have answered for it alone.",
    }),
  }),
]).annotate({
  description:
    "What became of one post of a bulk request: `created`, with the post, or `refused`, with why.",
  identifier: "BulkPostResult",
});

export type BulkPostResult = typeof BulkPostResultSchema.Type;

const createdCountDescription =
  "How many posts it made, or answered again from an earlier request.";

export const BulkResultSchema = Schema.Struct({
  created: Schema.Int.annotateKey({ description: createdCountDescription }),
  items: Schema.Array(BulkPostResultSchema).annotateKey({
    description: "One result per post, in the order sent.",
  }),
  refused: Schema.Int.annotateKey({
    description: "How many posts it refused.",
  }),
}).annotate({
  description: "What a bulk request came to.",
  identifier: "BulkResult",
});

export type BulkResult = typeof BulkResultSchema.Type;

export const PostImportSchema = Schema.Struct({
  csv: Schema.String.check(Schema.isMaxLength(maxImportLength)).annotateKey({
    description: `The CSV file, as text, ${String(maxImportLength)} characters at most and ${String(maxImportRows)} rows under its first line, which names the columns.`,
  }),
  dryRun: Schema.optionalKey(Schema.Boolean).annotateKey({
    description: "True to check the file and make nothing. Left out, false.",
  }),
}).annotate({
  description: "A CSV file of posts to create and send, one per row.",
  identifier: "PostImport",
});

export type PostImport = typeof PostImportSchema.Type;

const rowDescription =
  "The row's place under the file's first line, from 1. Blank lines are not counted.";

export const ImportRowResultSchema = Schema.Union([
  Schema.TaggedStruct("created", {
    post: PostSchema.annotateKey({ description: "The post made." }),
    replayed: Schema.Boolean.annotateKey({ description: replayedDescription }),
    row: Schema.Int.annotateKey({ description: rowDescription }),
  }),
  Schema.TaggedStruct("valid", {
    row: Schema.Int.annotateKey({ description: rowDescription }),
  }),
  Schema.TaggedStruct("refused", {
    refusal: PostRefusalSchema.annotateKey({
      description: "What `posts.create` would have answered for it.",
    }),
    row: Schema.Int.annotateKey({ description: rowDescription }),
  }),
  Schema.TaggedStruct("unreadable", {
    cells: Schema.optionalKey(
      Schema.Struct({
        expected: Schema.Int.annotateKey({
          description: "How many cells the first line names.",
        }),
        found: Schema.Int.annotateKey({
          description: "How many cells the row has.",
        }),
      })
    ).annotateKey({
      description:
        "Set when the row has more or fewer cells than the first line names, as a comma its text did not quote makes it. Such a row is not read at all, and `problems` is empty.",
    }),
    problems: Schema.Array(ImportCellProblemSchema).annotateKey({
      description: "The cells that could not be read.",
    }),
    row: Schema.Int.annotateKey({ description: rowDescription }),
  }),
]).annotate({
  description:
    "What became of one row of a CSV import. `created`: its post was made. `valid`: it was checked and not made (a dry run, or another row kept the file from being imported). `refused`: with what `posts.create` would have answered for it. `unreadable`: with the cells that could not be read.",
  identifier: "ImportRowResult",
});

export type ImportRowResult = typeof ImportRowResultSchema.Type;

export const ImportResultSchema = Schema.Struct({
  created: Schema.Int.annotateKey({ description: createdCountDescription }),
  dryRun: Schema.Boolean.annotateKey({
    description: "Whether it only checked the file.",
  }),
  rows: Schema.Array(ImportRowResultSchema).annotateKey({
    description: "One result per row, in the file's order.",
  }),
}).annotate({
  description: "What a CSV import came to.",
  identifier: "ImportResult",
});

export type ImportResult = typeof ImportResultSchema.Type;

/** The longest `wait` takes, in seconds. */
export const maxOutcomeWaitSeconds = 60;

const wait = Schema.optionalKey(
  Schema.Int.check(
    Schema.isBetween({ maximum: maxOutcomeWaitSeconds, minimum: 0 })
  ).annotate({
    description: `How many seconds to wait for the outcome before answering, from 0 to ${String(maxOutcomeWaitSeconds)}. Left out, it answers at once.`,
  })
);

const nextCursorDescription =
  "The cursor of the next page, to send as `cursor`. Null on the last page.";

export const DraftPageSchema = Schema.Struct({
  items: Schema.Array(PostSchema).annotateKey({
    description: "The drafts of the page, newest first.",
  }),
  nextCursor: Schema.NullOr(Schema.String).annotateKey({
    description: nextCursorDescription,
  }),
}).annotate({
  description: "A page of drafts, newest first.",
  identifier: "DraftPage",
});

export type DraftPage = typeof DraftPageSchema.Type;

export const PostSortSchema = Schema.Literals([
  "createdDesc",
  "createdAsc",
  "scheduledDesc",
  "scheduledAsc",
]).annotate({
  description:
    "How a list of posts is ordered: by creation (`created…`) or by scheduled instant (`scheduled…`), newest first (`…Desc`) or oldest first (`…Asc`). A scheduled order lists only posts with a time.",
  identifier: "PostSort",
});

export type PostSort = typeof PostSortSchema.Type;

export const PostChannelSchema = Schema.Struct({
  channelId: UuidSchema.annotateKey({ description: channelIdDescription }),
  platform: PlatformSchema.annotateKey({
    description: "The channel's platform.",
  }),
}).annotate({
  description: "A channel a page's posts go to, and its platform.",
  identifier: "PostChannel",
});

export type PostChannel = typeof PostChannelSchema.Type;

export const PostPageSchema = Schema.Struct({
  channels: Schema.Array(PostChannelSchema).annotateKey({
    description:
      "The channels the page's posts go to that are still connected, with their platforms, so a client names each target without another call.",
  }),
  items: Schema.Array(PostSchema).annotateKey({
    description: "The posts of the page, in the order asked.",
  }),
  nextCursor: Schema.NullOr(Schema.String).annotateKey({
    description: nextCursorDescription,
  }),
}).annotate({
  description: "A page of posts, in the order asked.",
  identifier: "PostPage",
});

export type PostPage = typeof PostPageSchema.Type;

/** How many posts a page holds, unless `limit` says otherwise. */
export const defaultPostPageSize = 20;

/** The most posts a page holds. */
export const maxPostPageSize = 100;

/** How many drafts a page holds, unless `limit` says otherwise. */
export const defaultDraftPageSize = 20;

/** The most drafts a page holds. */
export const maxDraftPageSize = 50;

export const AttemptResultSchema = Schema.Literals([
  "published",
  "unconfirmed",
  "contentRejected",
  "channelDisconnected",
  "channelDisabled",
  "mediaRemoved",
  "mediaRejected",
  "rateLimited",
  "tokenExpired",
  "unavailable",
  "appNotAudited",
  "quotaExceeded",
  "appBillingLimit",
  "planLimit",
  "partsNotSent",
  "repliesNotAllowed",
  "paymentMethodRequired",
  "xCeilingReached",
  "paymentFailed",
  "perAccountPricingRequired",
  "xThreadCut",
  "forumThreadNameRequired",
  "chatMigrated",
  "cannotPost",
]).annotate({
  description:
    "How one attempt at publishing on a channel ended: `published`; `unconfirmed`, when Peal could not tell; or why it did not go out, as `FailureReason` says. A `rateLimited` or `unavailable` attempt is followed by another unless Peal gave up.",
  identifier: "AttemptResult",
});

export type AttemptResult = typeof AttemptResultSchema.Type;

export const PublicationAttemptSchema = Schema.Struct({
  attempt: Schema.Int.annotateKey({
    description: "The attempt's number in its round, from 1.",
  }),
  finishedAt: InstantSchema.annotateKey({
    description: "When the attempt ended, in UTC (ISO 8601).",
  }),
  part: Schema.Int.annotateKey({
    description: "The place of the part it sent, from 0 (the first part).",
  }),
  refusalCode: Schema.NullOr(Schema.String).annotateKey({
    description:
      "The code behind a refusal, for support and for programs that tell refusals apart more finely than `result`: the platform's own error code as it gave it (`duplicate`, `190`, `quotaExceeded`), or Peal's when Peal refused before calling the platform. Null when the attempt was not refused, or the refusal has no code. Codes are the platforms', and change with them.",
  }),
  result: AttemptResultSchema.annotateKey({ description: "How it ended." }),
  retryAt: Schema.NullOr(InstantSchema).annotateKey({
    description:
      "When Peal tried again, in UTC (ISO 8601). Null when it did not.",
  }),
  round: Schema.Int.annotateKey({
    description: "The round it belongs to: 1, and one more for each repost.",
  }),
  startedAt: InstantSchema.annotateKey({
    description: "When the attempt started, in UTC (ISO 8601).",
  }),
  targetId: UuidSchema.annotateKey({
    description: "The id of the target, the post on one channel, it was for.",
  }),
}).annotate({
  description: "One attempt at publishing a post on one of its channels.",
  identifier: "PublicationAttempt",
});

export type PublicationAttempt = typeof PublicationAttemptSchema.Type;

const isWebAddress = Schema.makeFilter(
  (address: string) => {
    if (!URL.canParse(address)) {
      return false;
    }

    const { protocol } = new URL(address);

    return protocol === "https:" || protocol === "http:";
  },
  { expected: "an http or https URL" }
);

export const TargetConfirmationSchema = Schema.Union([
  Schema.TaggedStruct("published", {
    permalink: Schema.NullOr(
      Schema.String.check(Schema.isMaxLength(2048), isWebAddress).annotate({
        format: "uri",
      })
    ).annotateKey({
      description:
        "The post's address on the platform, an http or https URL of 2048 characters at most. Null when you do not have it.",
    }),
  }),
  Schema.TaggedStruct("notPublished", {}),
]).annotate({
  description:
    "What a member found on the platform for an unconfirmed post: `published`, live there, or `notPublished`, not there.",
  identifier: "TargetConfirmation",
});

export type TargetConfirmation = typeof TargetConfirmationSchema.Type;

const post = {
  postId: UuidSchema.annotate({
    description: "The post's id, as `posts.list` answers it.",
  }),
};

const target = {
  ...post,
  targetId: UuidSchema.annotate({
    description:
      "The id of the post's target on one channel, from the post's `targets`.",
  }),
};

const idempotencyKeyHeader = Schema.optionalKey(
  Schema.String.check(
    Schema.isBetweenLength(1, maxIdempotencyKeyLength)
  ).annotate({
    description: `Any text of your choosing, 1 to ${String(maxIdempotencyKeyLength)} characters, such as a UUID, that makes the request safe to send again: within ${String(idempotencyKeyLifetimeHours)} hours, the same key with the same body answers what the first request made.`,
  })
);

const followUp = [
  Forbidden,
  PostNotFound,
  PostStatusConflict,
  TargetStatusConflict,
];

const scheduling = [
  Forbidden,
  PostNotFound,
  PostStatusConflict,
  ScheduleInPast,
  InvalidTimeZone,
  PostContentInvalid,
  UnknownChannels,
  UnknownMedia,
  PlanLimitReached,
];

/** A workspace's posts: drafts, the calendar, scheduling, and outcomes. */
export class PostsApi extends HttpApiGroup.make("posts")
  .add(
    HttpApiEndpoint.get("calendar", "/calendar", {
      error: [Forbidden, InvalidTimeRange],
      headers: workspaceHeaders,

      query: {
        from: InstantSchema.annotate({
          description:
            "The start of the range, included, in UTC (ISO 8601). At most 62 days before `to`.",
        }),
        to: InstantSchema.annotate({
          description:
            "The end of the range, excluded, in UTC (ISO 8601). After `from`, 62 days at most.",
        }),
      },
      success: Schema.Array(PostSchema),
    }).annotateMerge(
      OpenApi.annotations({
        externalDocs: docsLink("/developers/posting/list", "List posts"),
        description:
          "Lists the posts scheduled from `from` (included) to `to` (excluded), at most 62 days apart, by scheduled instant, with their channels and how each went. Drafts have no time and are not listed; cancelled posts are, with the time they had. Needs post:read.",
        summary: "List scheduled posts",
      })
    ),
    HttpApiEndpoint.get("list", "/", {
      error: [Forbidden, InvalidTimeRange, HttpApiError.BadRequest],
      headers: workspaceHeaders,

      query: {
        authorId: Schema.optionalKey(
          UuidSchema.annotate({
            description: "Only the posts this user created, by the user's id.",
          })
        ),
        channelId: Schema.optionalKey(
          UuidSchema.annotate({
            description: `Only the posts with a target on this channel. ${channelIdDescription}`,
          })
        ),
        createdVia: Schema.optionalKey(PostOriginViaSchema).annotateKey({
          description:
            "Only the posts created this way: `web`, `apiKey` or `application`.",
        }),
        cursor: Schema.optionalKey(
          Schema.String.annotate({
            description:
              "Where the page starts: the `nextCursor` of the page before, sent with the same filters and sort. Left out, the first page.",
          })
        ),
        from: Schema.optionalKey(
          InstantSchema.annotate({
            description:
              "Only the posts scheduled at or after this instant, in UTC (ISO 8601). Leaves out posts without a time.",
          })
        ),
        limit: Schema.optionalKey(
          Schema.Int.check(
            Schema.isBetween({ maximum: maxPostPageSize, minimum: 1 })
          ).annotate({
            description: `How many posts to answer, from 1 to ${String(maxPostPageSize)}. ${String(defaultPostPageSize)} when left out.`,
          })
        ),
        outcome: Schema.optionalKey(PostOutcomeSchema).annotateKey({
          description: "Only the finished posts that ended this way.",
        }),
        platform: Schema.optionalKey(PlatformSchema).annotateKey({
          description:
            "Only the posts with a target on a connected channel of this platform.",
        }),
        queueId: Schema.optionalKey(
          UuidSchema.annotate({
            description: "Only the posts this queue placed, by the queue's id.",
          })
        ),
        recyclingId: Schema.optionalKey(
          UuidSchema.annotate({
            description:
              "Only the posts this recycling rule made, by the rule's id.",
          })
        ),
        removed: Schema.optionalKey(
          Schema.Literals(["true", "false"]).annotate({
            description:
              "`true`: only the posts Peal deleted from at least one channel's platform. `false`: only the posts deleted from none.",
          })
        ),
        sort: Schema.optionalKey(PostSortSchema).annotateKey({
          description:
            "How the posts are ordered. `createdDesc` when left out.",
        }),
        status: Schema.optionalKey(PostStatusSchema).annotateKey({
          description: "Only the posts in this status.",
        }),
        tagId: Schema.optionalKey(
          UuidSchema.annotate({
            description:
              "Only the posts filed under this tag, by the tag's id, as `posts.tags.list` answers it.",
          })
        ),
        to: Schema.optionalKey(
          InstantSchema.annotate({
            description:
              "Only the posts scheduled before this instant, excluded, in UTC (ISO 8601). Leaves out posts without a time.",
          })
        ),
      },
      success: PostPageSchema,
    }).annotateMerge(
      OpenApi.annotations({
        externalDocs: docsLink("/developers/posting/list", "List posts"),
        description: `Lists the workspace's posts, whatever their state, a page at a time: ${defaultPostPageSize} unless \`limit\` (at most ${maxPostPageSize}) says otherwise. Every filter given must hold: \`status\` (draft, scheduled, publishing, finished, cancelled), \`outcome\` (how a finished post ended, such as \`failed\` or \`partiallyPublished\`), \`channelId\` (posts with a target on that channel), \`platform\` (posts with a target on a connected channel of that platform), \`tagId\` (posts filed under that tag), \`queueId\` (posts that queue placed), \`recyclingId\` (posts that recycling rule made), \`removed\` (\`true\`: posts Peal deleted from at least one channel's platform; \`false\`: posts deleted from none), \`from\` (included) and \`to\` (excluded), on the scheduled instant, which leave out posts without a time, \`createdVia\` (\`web\`, \`apiKey\` or \`application\`) and \`authorId\`. \`sort\` orders them by creation (\`createdDesc\`, the default, or \`createdAsc\`) or by scheduled instant (\`scheduledDesc\`, \`scheduledAsc\`, which list only posts with a time). Pass the page's \`nextCursor\` as \`cursor\`, with the same filters and sort, for the next page: a cursor marks where its page ended, so posts created, moved or deleted meanwhile make no page repeat or skip one; a cursor of another sort, or none a page gave, is a bad request. Each post comes whole, with its targets, their status, address and failure reason, and \`channels\` gives the platform of each channel the page names. Needs post:read and channel:read.`,
        summary: "List posts",
      })
    ),
    HttpApiEndpoint.post("create", "/", {
      error: [
        Forbidden,
        ScheduleInPast,
        InvalidTimeZone,
        PostContentInvalid,
        UnknownChannels,
        UnknownMedia,
        PlanLimitReached,
        IdempotencyKeyReused,
        PostNotFound,
        DuplicatePost,
        UnknownTags,
        ChannelSetNotFound,
        SignatureNotFound,
        QueueNotFound,
        QueueHasNoRoom,
      ],
      headers: {
        ...workspaceHeaders,
        "idempotency-key": idempotencyKeyHeader,
      },

      payload: NewPostSchema,
      query: { wait },
      success: PostSchema.pipe(HttpApiSchema.status(201)),
    }).annotateMerge(
      OpenApi.annotations({
        description: `Creates a post and sends it to some of the workspace's channels in one call: \`when\` is \`now\`, which publishes at once, \`at\` an instant, kept with its IANA time zone, or \`queue\`, which puts it on the next free slot of a queue (\`queueId\`, or the workspace's default queue), decided when the request is received so that posts sent together never take the same slot; it is then an ordinary scheduled post, through every rule a time chosen by hand goes through, the plan's room counted in the slot's month (PlanLimitReached, never a later month), and with no channel or channel set named it goes to the queue's (QueueHasNoRoom when the queue has no free slot within ${queueHorizonDays} days). Instead of listing channels, or beside them, it may name channel sets (\`channelSets\`, by id or name): it goes to their connected channels, with the options each set keeps where it gives none, and a channel of a set that is no longer connected is left out and told in the answer's \`warnings\`, never silently; a set none of whose channels is left, with no other channel, is refused (UnknownChannels). A channel on which it gives no options takes the channel's default options. \`defaultSignatures\` puts each channel's default signature under its text, and \`signatureId\` one signature on every channel: signatures are text of the post, counted against each platform's limit, and never added twice. It goes through every rule scheduling a draft does (each platform's limits on text, media and options, the account's own, the plan's), and answers every violation at once (PostContentInvalid): nothing is made then. In a workspace that asks for approvals, a post that needs one is answered with the status \`awaitingApproval\`: it keeps its time and goes out only once it is approved. What it publishes reaches the platforms' public, and cannot be taken back from Peal once it is out; until its time, cancel or unschedule it. Send an \`Idempotency-Key\` header (any text of your choosing, at most ${maxIdempotencyKeyLength} characters, such as a UUID) to make a request safe to send again: within ${idempotencyKeyLifetimeHours} hours, the same key with the same body answers the post the first request made, as it now stands, and makes no other; the same key with another body is refused (IdempotencyKeyReused), and answers PostNotFound once that post was deleted. Keys are kept per workspace, as digests. Apart from keys, a post whose content already goes to one of its channels less than ${duplicateWindowHours} hours from its time is refused (DuplicatePost), as a request made twice by mistake would be, unless it says \`allowDuplicate: true\`; scheduling a draft is not checked. It answers as soon as the post is made, while it publishes, unless \`wait\` says to wait for the outcome: up to that many seconds (${maxOutcomeWaitSeconds} at most) for a post that goes out now, the answer is then the post once every channel has its result (\`status\` \`finished\`, with its \`outcome\`, each target \`published\` with its \`permalink\` or \`failed\` with its \`failureReason\`), or the post as it stands when the time runs out, some targets still \`pending\` or \`publishing\`: it goes on publishing, and \`GET …/posts/{postId}/outcome\` waits for the rest. The answer is 201 either way: the post was made. \`shortenLinks: true\` sends its links shortened where the server has short links (\`links.status\`), \`false\` as written; left out, the post takes the workspace's default (\`byDefault\`) when it is made, and keeps it. Needs post:schedule and channel:read, and media:read when it shows media; an OAuth client needs the scope workspace:publish.`,
        externalDocs: docsLink(
          "/developers/posting",
          "Posting through the API"
        ),
        summary: "Create and send a post",
      })
    ),
    HttpApiEndpoint.post("bulk", "/bulk", {
      error: [Forbidden],
      headers: {
        ...workspaceHeaders,
        "idempotency-key": idempotencyKeyHeader,
      },

      payload: BulkPostsSchema,
      success: BulkResultSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description: `Creates and sends up to ${maxBulkPosts} posts in one request, each as \`create\` would: one post per item, each with its own channels, content, options and time, so the same content at several times, or at a time of its own on each channel, is several items. Items are taken in order, one at a time, each on its own: one refused keeps none of the others from being made, and nothing is undone. The answer is 200 whenever the request itself was read, even if every item was refused: \`items\` says, for each by its place in the request, \`created\` with its post, or \`refused\` with what \`create\` would have answered for it alone (its content's violations, unknown channels or media, a time gone by, the plan's limit, a duplicate). A request that cannot be read at all (malformed, no item, more than ${maxBulkPosts}) is 400, and makes nothing. The plan's limits hold across the request: once the month has no room, the items left are refused. Each item is checked against the posts made before it, the request's earlier items included, for the same content on the same channel (DuplicatePost). An \`Idempotency-Key\` header makes the whole request safe to send again within ${idempotencyKeyLifetimeHours} hours: each item is kept under the key and its place, so the same request sent again answers the posts it made (\`replayed\`), makes those that were not made the first time if they now can be, and an item that changed under the same key is refused (IdempotencyKeyReused). An item's own \`idempotencyKey\` is used instead of the header's for that item. Needs post:schedule and channel:read, and media:read for the items that show media; an OAuth client needs the scope workspace:publish.`,
        externalDocs: docsLink(
          "/developers/posting/bulk",
          "Many posts at once"
        ),
        summary: "Create and send several posts",
      })
    ),
    HttpApiEndpoint.post("import", "/import", {
      error: [Forbidden, ImportUnreadable],
      headers: {
        ...workspaceHeaders,
        "idempotency-key": idempotencyKeyHeader,
      },

      payload: PostImportSchema,
      success: ImportResultSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description: `Creates and sends the posts a CSV file lists, one per row, at most ${maxImportRows} rows under its first line, which names the columns, in any order: \`text\` and \`channels\` (channel ids separated by spaces, commas or semicolons) are required columns, \`at\` too (\`now\`, an instant with its offset such as 2026-11-20T09:00:00Z, or a local time without one such as 2026-11-20 10:00, read in the row's \`time_zone\`, an IANA zone, UTC if left out); \`media\` (ids of ready media of the workspace), \`allow_duplicate\` (\`true\` or \`false\`) and \`idempotency_key\` are optional. Cells follow RFC 4180, strictly: a cell with a comma, a quote or a line break is written between double quotes, a quote inside it doubled; a quote anywhere else is ImportUnreadable (\`strayQuote\`). Blank lines are no rows. The file is checked first, every row, as \`validate\` checks a post and as the file it is (a row an earlier row leaves no room for in its month, one that repeats an earlier row's content near its time, and one that carries an earlier row's key with another post are refused; a row with more or fewer cells than the first line names is unreadable, never guessed); unless every row is valid, nothing is made, and \`rows\` says which are \`valid\`, \`refused\` (with what \`create\` would have answered) or \`unreadable\` (with the cells at fault). \`dryRun\` stops there even when every row is valid. Otherwise the rows are then made in order as \`bulk\` makes its items, each \`created\` or, when something changed since the check or a row repeats an earlier one, \`refused\`. The answer is 200 once the file was read; a file that cannot be read at all is ImportUnreadable. An \`Idempotency-Key\` header works as on \`bulk\`, by row. A file has no column for short links: each post takes the workspace's default (\`links.status\`'s \`byDefault\`). Needs post:schedule, post:read and channel:read, and media:read for rows with media; an OAuth client needs the scope workspace:publish.`,
        externalDocs: docsLink(
          "/developers/posting/bulk",
          "Many posts at once"
        ),
        summary: "Import posts from CSV",
      })
    ),
    HttpApiEndpoint.post("validate", "/validate", {
      error: [Forbidden, ChannelSetNotFound, SignatureNotFound, QueueNotFound],
      headers: workspaceHeaders,

      payload: PostToValidateSchema,
      success: PostValidationSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Checks a post without making it, and changes nothing: send what `create` takes, or a draft (no `when`). It answers 200 whether or not the post would go through, with `valid` and everything that would refuse it, all at once: per channel, the text the channel receives, counted as its platform counts it against each of its limits, its hashtags, mentions, links and media, and every violation of the platform's rules (text, media formats, sizes, counts and durations, options) and of the account's own where its platform tells them; the channels and media that are not the workspace's; and, when `when` is given, whether the time can be kept (for `queue`, the slot it would take now, `queueSlot`, or why there is none, `queueNoRoom`: QueueNotFound when the queue is not the workspace's), whether the workspace's plan has room, and the channels that already have the same content from another post (`duplicates`, as DuplicatePost tells them; none with `allowDuplicate`). A post that is valid now can still be refused later: a channel disconnected, a plan's month filled meanwhile. Needs post:read and channel:read, and media:read when it shows media.",
        externalDocs: docsLink(
          "/developers/posting",
          "Posting through the API"
        ),
        summary: "Validate a post",
      })
    ),
    HttpApiEndpoint.get("get", "/:postId", {
      error: [Forbidden, PostNotFound],
      headers: workspaceHeaders,
      params: post,
      success: PostSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description: "Answers with a post of the workspace. Needs post:read.",
        summary: "Get a post",
      })
    ),
    HttpApiEndpoint.get("outcome", "/:postId/outcome", {
      error: [Forbidden, PostNotFound],
      headers: workspaceHeaders,
      params: post,
      query: { wait },
      success: PostSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description: `Answers with a post once it has gone out: it waits up to \`wait\` seconds (${maxOutcomeWaitSeconds} at most; none unless given) until every channel has its result, and answers the post then (\`status\` \`finished\`), or as it stands when the time runs out, which a client asks again. A draft, a cancelled post and a post scheduled for later than the wait are answered at once. Waiting changes nothing and holds nothing: the post publishes in its own job either way. Needs post:read.`,
        externalDocs: docsLink(
          "/developers/posting",
          "Posting through the API"
        ),
        summary: "Wait for a post's outcome",
      })
    ),
    HttpApiEndpoint.get("attempts", "/:postId/attempts", {
      error: [Forbidden, PostNotFound],
      headers: workspaceHeaders,
      params: post,
      success: Schema.Array(PublicationAttemptSchema),
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Lists every attempt Peal made at publishing the post, by channel, round and attempt, with how each ended. An attempt still in progress is not listed yet. Needs post:read.",
        summary: "List a post's attempts",
      })
    ),
    HttpApiEndpoint.put("update", "/:postId", {
      error: [
        Forbidden,
        PostNotFound,
        PostStatusConflict,
        PostContentInvalid,
        UnknownChannels,
        UnknownMedia,
        UnknownTags,
        ChannelSetNotFound,
        SignatureNotFound,
      ],
      headers: workspaceHeaders,
      params: post,
      payload: PostDraftSchema,
      success: PostSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Replaces a draft's content, channels and options: options left out are removed. Its tags are replaced by `tagIds` when given, and kept otherwise. A post that is no longer a draft is a conflict. Needs post:update, channel:read, and media:read when it shows media.",
        externalDocs: docsLink("/guides/posts/drafts", "Drafts and all posts"),
        summary: "Update a draft",
      })
    ),
    HttpApiEndpoint.put("setTags", "/:postId/tags", {
      error: [Forbidden, PostNotFound, UnknownTags],
      headers: workspaceHeaders,
      params: post,
      payload: PostTagsSchema,
      success: PostSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description: `Files a post under these tags of the workspace, ${maxTagsPerPost} at most, instead of those it had; an empty list takes them all off. Tags say nothing to the platforms, so a post takes them whatever its status, sent or not. Needs post:update.`,
        externalDocs: docsLink(
          "/guides/posts/organise",
          "Tags, signatures and channel sets"
        ),
        summary: "Set a post's tags",
      })
    ),
    HttpApiEndpoint.post("duplicate", "/:postId/duplicate", {
      error: [Forbidden, PostNotFound, PostContentInvalid],
      headers: workspaceHeaders,
      params: post,
      success: PostSchema.pipe(HttpApiSchema.status(201)),
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Makes a new draft that says what the post says, whatever the post's status: its text, its media, its channels with their text and options, and its tags. What the workspace no longer has is left out rather than refused: a channel disconnected since, with the text the post had there, media deleted since, a tag deleted since. The copy has no time, and its author is whoever asked; the post itself is not changed. Needs post:read and post:create, and channel:read.",
        externalDocs: docsLink(
          "/guides/posts/organise",
          "Tags, signatures and channel sets"
        ),
        summary: "Duplicate a post",
      })
    ),
    HttpApiEndpoint.post("schedule", "/:postId/schedule", {
      error: scheduling,
      headers: workspaceHeaders,
      params: post,
      payload: SchedulePostSchema,
      success: PostSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Schedules a draft on some of the workspace's channels at an instant, kept with the IANA time zone it was chosen in. The content must fit each platform's rules, its media included: file types, sizes, durations, dimensions, alt text, how many videos, and whether images and videos go together. A channel whose platform takes options needs those it requires, as the draft gives them on that channel: a channel the draft was not for has none yet. A time up to a minute ago publishes now. On a server that bills, the posts going out in that month (UTC) must fit the workspace's plan (PlanLimitReached). Where the workspace asks for an approval of this post (its approval policy), the post is not scheduled: it answers with the status `awaitingApproval`, keeps its time, and goes out only once approved; contributors may then ask too, with post:create. Needs post:schedule and channel:read, and media:read when it shows media.",
        externalDocs: docsLink("/guides/posts/schedule", "Schedule a post"),
        summary: "Schedule a draft",
      })
    ),
    HttpApiEndpoint.post("reschedule", "/:postId/reschedule", {
      error: scheduling,
      headers: workspaceHeaders,
      params: post,
      payload: PostScheduleSchema,
      success: PostSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Moves a scheduled post, or one awaiting approval, to another instant, or schedules a draft on the channels it has. A post that needs an approval it does not have waits for it (`awaitingApproval`). Moved to another month, or scheduled, it must fit that month's posts in the workspace's plan (PlanLimitReached). Needs post:schedule, and channel:read for a draft.",
        externalDocs: docsLink("/guides/posts/schedule", "Schedule a post"),
        summary: "Reschedule a post",
      })
    ),
    HttpApiEndpoint.post("enqueue", "/:postId/queue", {
      error: [...scheduling, QueueNotFound, QueueHasNoRoom, ChannelSetNotFound],
      headers: workspaceHeaders,
      params: post,
      payload: QueuePostSchema,
      success: PostSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description: `Puts a post on the next free slot of a queue (\`queueId\`, or the workspace's default queue), decided when the request is received so that posts added together never take the same slot. A draft is scheduled there as \`schedule\` schedules it, on \`channelIds\` when given, on the channels it has otherwise, or, when it has none, where the same content sent with \`when: queue\` would go: the queue's connected channels and its channel set's, with the options the set keeps and the channels' default options; a channel of either that is no longer connected is left out and told in \`warnings\` (\`queueChannelsDropped\`, \`channelsDropped\`), and none left is UnknownChannels; a scheduled post, or one awaiting approval, is moved there as \`reschedule\` moves it, on the channels it has. Every rule of scheduling applies at that time, the approval gate and the plan's room in the slot's month included (PlanLimitReached, never a later month). A queue without a free slot within ${queueHorizonDays} days is QueueHasNoRoom, and nothing is changed. Needs post:schedule and channel:read.`,
        externalDocs: docsLink(
          "/developers/posting/queues",
          "Queues, repeats and feeds"
        ),
        summary: "Add a post to a queue",
      })
    ),
    HttpApiEndpoint.post("unschedule", "/:postId/unschedule", {
      error: [Forbidden, PostNotFound, PostStatusConflict],
      headers: workspaceHeaders,
      params: post,
      success: PostSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Takes a scheduled post back to draft, so its text and media can change: it goes out at no time until it is scheduled again. A post already publishing is a conflict. Needs post:schedule.",
        externalDocs: docsLink("/guides/posts/schedule", "Schedule a post"),
        summary: "Unschedule a post",
      })
    ),
    HttpApiEndpoint.post("repost", "/:postId/targets/:targetId/repost", {
      error: followUp,
      headers: workspaceHeaders,
      params: target,
      success: PostSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Sends the post again, now, on one channel where it failed or is unconfirmed: a new round, with its own attempts. Check the platform first when it is unconfirmed, as it may be live already. A post of several parts goes on from the part after the last that is live; one failed as `partsNotSent` is refused (TargetStatusConflict), as Peal has no post to send the rest under: a part found by hand has no id, or the part to reply to is gone. Needs post:schedule.",
        externalDocs: docsLink("/guides/posts/schedule", "Schedule a post"),
        summary: "Repost on a channel",
      })
    ),
    HttpApiEndpoint.delete("removeTarget", "/:postId/targets/:targetId", {
      error: [...followUp, LastTargetLeft],
      headers: workspaceHeaders,
      params: target,
      success: PostSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Takes one channel off a post that waits for its time (scheduled, or awaiting approval): it goes out on its other channels, at its time, and never on this one, whose target is `cancelled` with `dropped`, and the texts and media its parts had there go with it. The post keeps its time and its queue slot. A channel already taken off answers the post as it is, so sending the request again is safe. Refused for a post that is publishing or done, or a draft, whose channels change with an update (PostStatusConflict), for a channel cancelled with its post (TargetStatusConflict), and for the last channel the post still goes out on (LastTargetLeft: cancel the post instead). It is an edit of the post: when your posts need an approval, the approval given no longer covers it, and it waits for one again; a post awaiting approval keeps its request, which covers what it now is. A post taken back to draft keeps the channels it still had. Webhooks hear `post.cancelled` naming this channel alone. Needs post:schedule, or, for a post awaiting approval, leave to ask for posts to go out.",
        externalDocs: docsLink(
          "/developers/posting",
          "Posting through the API"
        ),
        summary: "Remove a channel from a post",
      })
    ),
    HttpApiEndpoint.post("confirm", "/:postId/targets/:targetId/confirm", {
      error: followUp,
      headers: workspaceHeaders,
      params: target,
      payload: TargetConfirmationSchema,
      success: PostSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Says what you found on the platform for a post unconfirmed on one channel: `published`, with its address if you have it, or `notPublished`, which fails it there so it can be reposted. Its notifications are marked read. Needs post:schedule.",
        externalDocs: docsLink("/guides/posts/schedule", "Schedule a post"),
        summary: "Confirm a post on a channel",
      })
    ),
    HttpApiEndpoint.post(
      "leaveOutRest",
      "/:postId/targets/:targetId/leave-out-rest",
      {
        error: followUp,
        headers: workspaceHeaders,
        params: target,
        success: PostSchema,
      }
    ).annotateMerge(
      OpenApi.annotations({
        description:
          "Publishes the post on one channel without the parts that did not go out after its first: a first comment the platform refused, or the rest of a thread. The target must be failed or unconfirmed with its first part live (`parts.live`); it becomes `published`, as that part, with `partsLeftOut`, and the post's outcome follows. Its notifications are marked read. Anything else is TargetStatusConflict. Needs post:schedule.",
        externalDocs: docsLink(
          "/developers/posting",
          "Posting through the API"
        ),
        summary: "Publish a channel without its first comment",
      })
    ),
    HttpApiEndpoint.post(
      "unpublishTarget",
      "/:postId/targets/:targetId/unpublish",
      {
        error: [Forbidden, PostNotFound, LivePostNotChangeable],
        headers: workspaceHeaders,
        params: target,
        query: { wait },
        success: LivePostChangeSchema.pipe(HttpApiSchema.status(202)),
      }
    ).annotateMerge(
      OpenApi.annotations({
        description: `Deletes the post from one channel's platform, for everyone: every part of a thread, the last first, so a deletion that stops midway leaves a shorter thread that still reads from its start. It cannot be undone from Peal. The request is accepted (202) and a job deletes it, one call at a time with the channel's other calls; a part the platform no longer has counts as deleted (\`alreadyGone\`), and a call that fails is tried again (as long as the platform asks to wait, and five more times while it cannot be reached), after which the change is \`failed\` with its \`code\` and asking again deletes the parts left. \`wait\` waits up to that many seconds (${maxOutcomeWaitSeconds} at most) for the change to end, and answers it as it then stands. Once done, the target keeps the status \`published\` with its \`removedAt\` (the month's count and the usage stay, as the post did go out), analytics stops reading it and keeps what it read, and the inbox stops reading its comments and keeps those it has. Refused (LivePostNotChangeable) before anything is called where it is not live there, was deleted already, Peal has no id for a part of it, the platform does not let Peal delete it (the capabilities' \`livePost\` say so beforehand), another change of it is pending, the channel cannot be used, or a boost that is not over shows it. Webhooks hear \`post.unpublished\` or \`post.unpublish_failed\`. Needs post:publish; an OAuth client needs the scope workspace:publish.`,
        externalDocs: docsLink(
          "/developers/posting/published",
          "After a post is published"
        ),
        summary: "Unpublish a post on a channel",
      })
    ),
    HttpApiEndpoint.post("editTarget", "/:postId/targets/:targetId/edit", {
      error: [
        Forbidden,
        PostNotFound,
        LivePostNotChangeable,
        PostContentInvalid,
      ],
      headers: workspaceHeaders,
      params: target,
      payload: LivePostEditSchema,
      query: { wait },
      success: LivePostChangeSchema.pipe(HttpApiSchema.status(202)),
    }).annotateMerge(
      OpenApi.annotations({
        description: `Replaces the text of one part of the post (\`part\`, from 0, the post itself by default) on one channel's platform, for everyone: only the text changes, never the media, the options or the time. The change is public at once. Peal edits on Mastodon and Google Business Profile; the capabilities' \`livePost.edit\` say where, and \`editBlockedBy\` why not elsewhere. The text is checked as that channel's text is when a post is scheduled (PostContentInvalid, a Mastodon content warning counted), and must not be empty. The request is accepted (202) and a job makes the edit, one call at a time with the channel's other calls; a call that fails is tried again as a deletion is, after which the change is \`failed\` with its \`code\` (\`postGone\` when the platform no longer has the post, \`pollNotEditable\` for a Mastodon post with a poll, which the edit would remove, \`permissionDenied\` for a Mastodon channel to reconnect) and may be asked again. \`wait\` waits up to that many seconds (${maxOutcomeWaitSeconds} at most) for it to end. Once done, the text is that part's own text on that channel in Peal (the other channels keep theirs), the target has its \`editedAt\`, and Peal keeps no earlier text. Refused (LivePostNotChangeable) before anything is called where it is not live there, was deleted, Peal has no id for that part, the platform does not let Peal edit it, another change of it is pending, the channel cannot be used, or your posts need an approval (\`approvalRequired\`: an approver makes the edit). Webhooks hear \`post.edited\` or \`post.edit_failed\`. Needs post:publish; an OAuth client needs the scope workspace:publish.`,
        externalDocs: docsLink(
          "/developers/posting/published",
          "After a post is published"
        ),
        summary: "Edit a published post on a channel",
      })
    ),
    HttpApiEndpoint.post("unpublish", "/:postId/unpublish", {
      error: [Forbidden, PostNotFound],
      headers: workspaceHeaders,
      params: post,
      success: PostUnpublishSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Deletes the post from every channel's platform where it can be, as unpublishing it on each channel does, and answers the change made on each (`changes`) and, beside them, why it could not be on the others (`refused`, each with the target and the reason LivePostNotChangeable gives): one channel that cannot never fails the whole request. It cannot be undone from Peal. Needs post:publish; an OAuth client needs the scope workspace:publish.",
        externalDocs: docsLink(
          "/developers/posting/published",
          "After a post is published"
        ),
        summary: "Unpublish a post",
      })
    ),
    HttpApiEndpoint.get("changes", "/:postId/changes", {
      error: [Forbidden, PostNotFound],
      headers: workspaceHeaders,
      params: post,
      success: LivePostChangesSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Lists the changes asked of the post once it was live (deleting it from a channel's platform, or editing its text there), newest first, each with its `kind` and where it stands: `pending`, `done` or `failed` with its `code`. Needs post:read.",
        externalDocs: docsLink(
          "/developers/posting/published",
          "After a post is published"
        ),
        summary: "List a post's changes",
      })
    ),
    HttpApiEndpoint.post("cancel", "/:postId/cancel", {
      error: [Forbidden, PostNotFound, PostStatusConflict],
      headers: workspaceHeaders,
      params: post,
      success: PostSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Cancels a draft, a scheduled post or one awaiting approval. A post already publishing finishes with what its channels did: those not yet sent are cancelled. Needs post:schedule.",
        externalDocs: docsLink("/guides/posts/schedule", "Schedule a post"),
        summary: "Cancel a post",
      })
    )
  )
  .middleware(WorkspaceAccess)
  .middleware(Authentication)
  .prefix("/api/v1/posts") {}
