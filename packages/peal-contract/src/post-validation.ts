import { Schema } from "effect";

import {
  PaidPlanSchema,
  PlanLimitSchema,
  PlanSchema,
} from "./billing-plans.ts";
import { PostWarningSchema } from "./channel-sets.ts";
import { DuplicateOnChannelSchema } from "./duplicate-post.ts";
import { InstantSchema } from "./instant.ts";
import { Int64Schema } from "./int64.ts";
import { PlatformSchema } from "./platform.ts";
import { ContentViolationSchema } from "./post-content-invalid.ts";
import { TextUnitSchema } from "./post-text.ts";
import { QueueNoRoomSchema } from "./queue-has-no-room.ts";

const UuidSchema = Schema.String.annotate({ format: "uuid" });

export const TextCountSchema = Schema.Struct({
  length: Schema.Int.annotateKey({
    description: "The text's length, counted in `unit`.",
  }),
  maximum: Schema.Int.annotateKey({
    description: "The most the platform takes, in the same unit.",
  }),
  unit: TextUnitSchema.annotateKey({ description: "What is counted." }),
}).annotate({
  description:
    "A text's length in one of the units a platform counts in, and its limit.",
  identifier: "TextCount",
});

export type TextCount = typeof TextCountSchema.Type;

export const LimitedCountSchema = Schema.Struct({
  count: Schema.Int.annotateKey({ description: "How many the post holds." }),
  maximum: Schema.NullOr(Schema.Int).annotateKey({
    description:
      "The most the platform takes. Null when Peal knows no limit for the platform.",
  }),
}).annotate({
  description:
    "How many of something a post holds, and the most its platform takes.",
  identifier: "LimitedCount",
});

export type LimitedCount = typeof LimitedCountSchema.Type;

const hashtagsDescription = "How many hashtags it holds.";

const linksDescription = "How many different links it holds.";

const mediaDescription =
  "How many images and videos the channel receives with it.";

const mentionsDescription = "How many mentions it holds.";

const textCountsDescription =
  "Its length against each of the platform's limits, one per limit: Bluesky counts graphemes and bytes. None where the format the options choose sends no text.";

export const PartPreviewSchema = Schema.Struct({
  hashtags: LimitedCountSchema.annotateKey({
    description: hashtagsDescription,
  }),
  links: LimitedCountSchema.annotateKey({ description: linksDescription }),
  media: LimitedCountSchema.annotateKey({ description: mediaDescription }),
  mentions: LimitedCountSchema.annotateKey({
    description: mentionsDescription,
  }),
  part: Schema.Int.annotateKey({
    description:
      "The part's place, from 1: the place a violation of this part names.",
  }),
  text: Schema.String.annotateKey({
    description: "The text the channel receives for the part.",
  }),
  textCounts: Schema.Array(TextCountSchema).annotateKey({
    description: textCountsDescription,
  }),
}).annotate({
  description:
    "What a part of a post after its first would be on a channel, counted as the platform counts it.",
  identifier: "PartPreview",
});

export type PartPreview = typeof PartPreviewSchema.Type;

export const ChannelPreviewSchema = Schema.Struct({
  channelId: UuidSchema.annotateKey({
    description: "The channel's id, as `channels.list` answers it.",
  }),
  hashtags: LimitedCountSchema.annotateKey({
    description: hashtagsDescription,
  }),
  links: LimitedCountSchema.annotateKey({ description: linksDescription }),
  media: LimitedCountSchema.annotateKey({ description: mediaDescription }),
  mentions: LimitedCountSchema.annotateKey({
    description: mentionsDescription,
  }),
  parts: Schema.Array(PartPreviewSchema).annotateKey({
    description:
      "The parts after the first, in order; none for a post alone. They are previewed whether or not the platform takes parts: where it takes none, `violations` holds `tooManyParts`.",
  }),
  platform: PlatformSchema.annotateKey({
    description: "The channel's platform.",
  }),
  text: Schema.String.annotateKey({
    description:
      "The text the channel receives for the first part: its override there, or the post's own, signatures included.",
  }),
  textCounts: Schema.Array(TextCountSchema).annotateKey({
    description: textCountsDescription,
  }),
  textNotSent: Schema.optionalKey(Schema.Literal(true)).annotateKey({
    description:
      "True when the post has text for the channel and its format (a story) goes out without it: a note, not a violation. Left out otherwise.",
  }),
  violations: Schema.Array(ContentViolationSchema).annotateKey({
    description:
      "Everything the platform, or the account, would refuse on this channel; a violation of a later part names it by `part`.",
  }),
}).annotate({
  description:
    "What a post would be on one of its channels: its first part as the channel receives it, counted as the platform counts it, the parts after it, and what the platform or the account would refuse.",
  identifier: "ChannelPreview",
});

export type ChannelPreview = typeof ChannelPreviewSchema.Type;

export const ScheduleCheckSchema = Schema.Literals([
  "ok",
  "inPast",
  "invalidTimeZone",
]).annotate({
  description:
    "Whether a post's time can be kept. `ok`: it can. `inPast`: it is more than a minute ago. `invalidTimeZone`: its zone is no IANA time zone.",
  identifier: "ScheduleCheck",
});

export type ScheduleCheck = typeof ScheduleCheckSchema.Type;

export const PlanShortfallSchema = Schema.Struct({
  allowed: Int64Schema.annotateKey({
    description:
      "How many of `limit` the plan allows, across every workspace of its billing account.",
  }),
  billingUrl: Schema.String.annotateKey({
    description:
      "The workspace's billing page in the web app, where an owner or an admin orders a plan.",
  }),
  limit: PlanLimitSchema.annotateKey({
    description: "The limit the post would pass.",
  }),
  plan: PlanSchema.annotateKey({ description: "The workspace's plan." }),
  planWithRoom: Schema.NullOr(PaidPlanSchema).annotateKey({
    description:
      "The plan with room for the post: `payAsYouGo` when a payment method gives room. Null when no plan holds that much.",
  }),
  used: Int64Schema.annotateKey({
    description:
      "How many the workspace holds now, counted as the limit counts them.",
  }),
}).annotate({
  description:
    "The limit of the workspace's plan a post would pass, as PlanLimitReached tells it.",
  identifier: "PlanShortfall",
});

export type PlanShortfall = typeof PlanShortfallSchema.Type;

export const PostValidationSchema = Schema.Struct({
  awaitsApproval: Schema.Boolean.annotateKey({
    description:
      "Whether the post, sent as it is, would wait for an approval, as the workspace asks of this caller: it would be made with the status `awaitingApproval`, and go out only once approved. False when the request gave no time.",
  }),
  channels: Schema.Array(ChannelPreviewSchema).annotateKey({
    description:
      "One preview per channel of the workspace the post names, in the order given.",
  }),
  duplicates: Schema.Array(DuplicateOnChannelSchema).annotateKey({
    description:
      "The channels that already have the same content from another post near its time, which `posts.create` refuses unless told `allowDuplicate`. Empty when the request gave no time, or allowed them.",
  }),
  planLimit: Schema.NullOr(PlanShortfallSchema).annotateKey({
    description:
      "The limit of the plan the post would pass. Null when the plan has room, on a server that does not bill, or when the request gave no time.",
  }),
  queueNoRoom: Schema.optionalKey(QueueNoRoomSchema).annotateKey({
    description:
      "Why the queue the request adds it to has no slot for it. Left out when it has one, or the request adds it to no queue.",
  }),
  queueSlot: Schema.optionalKey(InstantSchema).annotateKey({
    description:
      "The slot of the queue it would take if sent now, in UTC (ISO 8601), at which everything else was checked. Left out when the request adds it to no queue, or the queue has no free slot.",
  }),
  schedule: Schema.NullOr(ScheduleCheckSchema).annotateKey({
    description:
      "Whether its time can be kept. Null when the request gave no time.",
  }),
  unknownChannels: Schema.Array(Schema.String).annotateKey({
    description:
      "The ids of the channels it names that are not the workspace's.",
  }),
  unknownMedia: Schema.Array(Schema.String).annotateKey({
    description:
      "The ids of the media it shows that are not the workspace's, or not ready.",
  }),
  valid: Schema.Boolean.annotateKey({
    description:
      "True when nothing in this answer refuses the post. It can still be refused later, if a channel is disconnected or the plan's month fills meanwhile.",
  }),
  violations: Schema.Array(ContentViolationSchema).annotateKey({
    description:
      "What is wrong with the post whatever the channel: no channel at all, or a text or options for a channel it does not go to.",
  }),
  warnings: Schema.optionalKey(Schema.Array(PostWarningSchema)).annotateKey({
    description:
      "What the post would be made without or meet, such as channels of the sets it names that are no longer connected. Left out when there is nothing to say.",
  }),
}).annotate({
  description:
    "What sending a post would come to, with nothing made: `valid`, and everything that would refuse it, all at once.",
  identifier: "PostValidation",
});

export type PostValidation = typeof PostValidationSchema.Type;
