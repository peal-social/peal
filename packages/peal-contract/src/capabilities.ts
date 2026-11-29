import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api";

import { Authentication } from "./authentication.ts";
import { ChannelNotFound } from "./channel-not-found.ts";
import { channelIdParameter } from "./channels.ts";
import { docsLink } from "./docs-link.ts";
import { FieldDescriptionSchema } from "./field-description.ts";
import { Forbidden } from "./forbidden.ts";
import { ByteCountSchema } from "./int64.ts";
import { LookupDescriptionSchema } from "./lookups.ts";
import { MediaContentTypeSchema, MediaKindSchema } from "./media.ts";
import { PlatformSchema } from "./platform.ts";
import { TextUnitSchema } from "./post-text.ts";
import { TikTokBlockSchema } from "./tiktok.ts";
import { WorkspaceAccess } from "./workspace-access.ts";
import { workspaceHeaders } from "./workspace-header.ts";

// What a post on a platform, or on one channel, may hold, described as data
// so a client need not know each platform's rules. The server's rules
// (src/publishing/domain/platform-capabilities.ts, from platform-rules.ts
// and each platform's options class) are the source; a test keeps the
// figures here equal to the client copy in `peal-contract/post-text`.

/**
 * The version of this description: 1. It goes up when a field changes
 * meaning or leaves; fields, platforms, lookups and restrictions are added
 * under the same version, so clients skip what they do not know.
 */
export const capabilitiesVersion = 1;

export const TextLimitSchema = Schema.Struct({
  maximum: Schema.Int.annotateKey({
    description: "The most the text may hold, counted in `unit`.",
  }),
  unit: TextUnitSchema.annotateKey({
    description: "What `maximum` counts.",
  }),
}).annotate({
  description:
    "A limit on a post's text: at most `maximum`, counted in `unit`.",
  identifier: "TextLimit",
});

export type TextLimit = typeof TextLimitSchema.Type;

export const TextCapabilitiesSchema = Schema.Struct({
  forbiddenCharacters: Schema.Array(Schema.String).annotateKey({
    description: "Characters the platform refuses anywhere in the text.",
  }),
  limits: Schema.Array(TextLimitSchema).annotateKey({
    description:
      "The limits on the text. Every one applies, the last one being Peal's own.",
  }),
  limitsWithMedia: Schema.optionalKey(
    Schema.Array(TextLimitSchema)
  ).annotateKey({
    description:
      "The limits on a part's text when the part shows media (a caption), in place of `limits`, the last one being Peal's own. Left out where `limits` apply with media too.",
  }),
  maxHashtags: Schema.NullOr(Schema.Int).annotateKey({
    description:
      "The most hashtags the text may hold. Null when Peal does not check it.",
  }),
  maxLinks: Schema.NullOr(Schema.Int).annotateKey({
    description:
      "The most different links the text may hold: the same link twice counts once. Null when Peal does not check it.",
  }),
  maxMentions: Schema.NullOr(Schema.Int).annotateKey({
    description:
      "The most mentions the text may hold. Null when Peal does not check it.",
  }),
}).annotate({
  description:
    "What a platform takes of a post's text. A count that is null is one Peal does not check, and the platform may still refuse the post.",
  identifier: "TextCapabilities",
});

export const MediaFormatSchema = Schema.Struct({
  contentType: MediaContentTypeSchema.annotateKey({
    description: "The file type these limits are for.",
  }),
  kind: MediaKindSchema.annotateKey({
    description: "What kind of file the type is.",
  }),
  maxAspectRatio: Schema.NullOr(Schema.Finite).annotateKey({
    description:
      "The widest the file may be: its width divided by its height, the bound included. Null when Peal checks no such limit.",
  }),
  maxByteSize: Schema.NullOr(ByteCountSchema).annotateKey({
    description:
      "The largest the file may be, in bytes. Null when Peal checks no such limit.",
  }),
  maxDurationMs: Schema.NullOr(Schema.Int).annotateKey({
    description:
      "The longest the file may play, in milliseconds. Null when Peal checks no such limit.",
  }),
  maxMediaWith: Schema.NullOr(Schema.Int).annotateKey({
    description:
      "The most files a post holding a file of this type may show. Null when Peal checks no such limit.",
  }),
  maxPixels: Schema.NullOr(Schema.Int).annotateKey({
    description:
      "The most pixels the file may have: its width times its height. Null when Peal checks no such limit.",
  }),
  maxSide: Schema.NullOr(Schema.Int).annotateKey({
    description:
      "The most pixels each of the width and the height may have. Null when Peal checks no such limit.",
  }),
  maxSideSum: Schema.optionalKey(Schema.Int).annotateKey({
    description:
      "The most pixels the width and the height may have together. Left out where the platform has no such limit.",
  }),
  minAspectRatio: Schema.NullOr(Schema.Finite).annotateKey({
    description:
      "The tallest the file may be: its width divided by its height, the bound included. Null when Peal checks no such limit.",
  }),
  minByteSize: Schema.NullOr(ByteCountSchema).annotateKey({
    description:
      "The smallest the file may be, in bytes. Null when Peal checks no such limit.",
  }),
  minDurationMs: Schema.NullOr(Schema.Int).annotateKey({
    description:
      "The shortest the file may play, in milliseconds. Null when Peal checks no such limit.",
  }),
  minSide: Schema.NullOr(Schema.Int).annotateKey({
    description:
      "The fewest pixels each of the width and the height may have. Null when Peal checks no such limit.",
  }),
}).annotate({
  description:
    "What a platform takes of one file type. A limit that is null is one the platform does not have, or that Peal does not check.",
  identifier: "MediaFormat",
});

export type MediaFormat = typeof MediaFormatSchema.Type;

export const MediaCapabilitiesSchema = Schema.Struct({
  altText: Schema.Struct({
    maxLength: Schema.Int.annotateKey({
      description:
        "The longest alt text of one image or video, in code points.",
    }),
    shown: Schema.NullOr(Schema.Boolean).annotateKey({
      description:
        "Whether the platform shows the alt text. Null when Peal does not know.",
    }),
  }).annotateKey({
    description: "What the platform takes of each file's alt text.",
  }),
  formats: Schema.NullOr(Schema.Array(MediaFormatSchema)).annotateKey({
    description:
      "The file types the platform takes, each with its limits; a type left out is refused. Null when Peal knows none of the platform's media rules yet.",
  }),
  maxCount: Schema.Int.annotateKey({
    description: "The most images and videos a post may show, together.",
  }),
  maxTotalByteSize: Schema.optionalKey(ByteCountSchema).annotateKey({
    description:
      "The most bytes all of a part's files may weigh together. Left out where the platform has no such limit.",
  }),
  maxVideos: Schema.NullOr(Schema.Int).annotateKey({
    description:
      "The most videos a post may show. Null when Peal checks no such limit apart from `maxCount`.",
  }),
  mixesKinds: Schema.NullOr(Schema.Boolean).annotateKey({
    description:
      "Whether one post may show images and videos together. Null when Peal does not know.",
  }),
  required: Schema.Boolean.annotateKey({
    description:
      "Whether the platform publishes nothing without an image or a video.",
  }),
}).annotate({
  description: "What a platform takes of a post's images and videos.",
  identifier: "MediaCapabilities",
});

export const PostFormatCapabilitiesSchema = Schema.Struct({
  description: Schema.String.annotateKey({
    description: "What the format is, in a sentence, in English.",
  }),
  media: MediaCapabilitiesSchema.annotateKey({
    description: "What a post of this format takes of images and videos.",
  }),
  name: Schema.String.annotateKey({
    description:
      "The format's name, as the platform's options take it in `format`, such as `story`.",
  }),
  sendsText: Schema.Boolean.annotateKey({
    description:
      "Whether the post's text goes out with this format. A story is sent without it.",
  }),
}).annotate({
  description:
    "A kind of post whose rules differ from a feed post's on its platform, chosen by the options' `format`: its images and videos, and whether the post's text goes out with it. The text, when sent, is limited as `text` says. A format takes no parts after the first.",
  identifier: "PostFormatCapabilities",
});

export type PostFormatCapabilities = typeof PostFormatCapabilitiesSchema.Type;

const optionName = (description: string) =>
  Schema.String.annotateKey({ description });

export const OptionConstraintSchema = Schema.Union([
  Schema.TaggedStruct("needsOneOf", {
    field: optionName("The yes-or-no option the rule is about."),
    oneOf: Schema.Array(Schema.String).annotateKey({
      description:
        "The yes-or-no options one of which must be true while `field` is true.",
    }),
  }),
  Schema.TaggedStruct("notWith", {
    field: optionName("The yes-or-no option the rule is about."),
    other: optionName(
      "The option that must not have `value` while `field` is true."
    ),
    value: Schema.String.annotateKey({
      description: "The value `other` must not have.",
    }),
  }),
  Schema.TaggedStruct("neededWith", {
    field: optionName("The option the rule is about."),
    other: optionName("The option whose value decides."),
    values: Schema.Array(Schema.String).annotateKey({
      description:
        "The values of `other` that make `field` needed. An `other` left out counts as its `ifLeftOut`.",
    }),
  }),
  Schema.TaggedStruct("onlyWith", {
    field: optionName("The option the rule is about."),
    other: optionName("The option whose value decides."),
    values: Schema.Array(Schema.String).annotateKey({
      description:
        "The only values of `other` with which `field` is taken. An `other` left out counts as its `ifLeftOut`.",
    }),
  }),
]).annotate({
  description:
    "A rule between two options of a platform. `needsOneOf`: when the yes-or-no `field` is true, one of `oneOf` must be true too. `notWith`: when `field` is true, `other` must not have `value`. `neededWith`: `field` is needed while `other` has one of `values`. `onlyWith`: `field` is refused unless `other` has one of `values`.",
  identifier: "OptionConstraint",
});

export type OptionConstraint = typeof OptionConstraintSchema.Type;

/** The counts of a post Peal reads, where the platform gives them. */
export const postCountNames = [
  "likes",
  "reposts",
  "replies",
  "quotes",
  "impressions",
  "clicks",
  "reach",
  "saves",
] as const;

/** The numbers of an account Peal reads, where the platform gives them. */
export const accountNumberNames = [
  "followers",
  "following",
  "posts",
  "views",
  "reach",
] as const;

export const LivePostBlockerSchema = Schema.Literals([
  "noApi",
  "permission",
  "unverified",
]).annotate({
  description:
    "Why Peal cannot change a post once it is live on a platform. `noApi`: the platform has no call for it. `permission`: it needs a permission Peal does not ask for, which the platform grants after a review. `unverified`: the platform's documentation does not say that Peal's permissions allow it, so Peal does not try it on members' accounts.",
  identifier: "LivePostBlocker",
});

export type LivePostBlocker = typeof LivePostBlockerSchema.Type;

export const PlatformCapabilitiesSchema = Schema.Struct({
  analytics: Schema.Struct({
    accountNumbers: Schema.Array(
      Schema.Literals(accountNumberNames)
    ).annotateKey({
      description:
        "The numbers of the account Peal reads day by day. Empty where it reads none; a number left out is one the platform does not give.",
    }),
    perPost: Schema.Boolean.annotateKey({
      description:
        "Whether Peal reads the counts of each post published there: for a platform, on any of its channels; for a channel, on that one (a LinkedIn company page, not a profile).",
    }),
    postCounts: Schema.Array(Schema.Literals(postCountNames)).annotateKey({
      description:
        "The counts Peal reads of each post there. Empty where it reads none; a count left out is one the platform does not give.",
    }),
  }).annotateKey({
    description: "What Peal reads of the posts and the account there.",
  }),
  followUps: Schema.NullOr(
    Schema.Struct({
      commentNeeds: Schema.optionalKey(
        Schema.Literal("pageAdministrator")
      ).annotateKey({
        description:
          "Who on the account may comment, where the platform restricts it: `pageAdministrator`, on a LinkedIn page, the page's administrator. Left out elsewhere.",
      }),
      commentTextLimits: Schema.optionalKey(
        Schema.Array(TextLimitSchema)
      ).annotateKey({
        description: "The limits on a comment's text, for `kind` `comment`.",
      }),
      kind: Schema.Literals(["thread", "comment"]).annotateKey({
        description:
          "`thread`: replies, each to the part before it, which follow the rules of a post there, text and media. `comment`: comments the account posts under its post once it is live, text alone.",
      }),
      maxCount: Schema.Int.annotateKey({
        description: "The most parts a post may have after its first.",
      }),
    }).annotate({
      description:
        "The parts a post may have on a platform after its first (`content.followUps`): replies in a thread, or comments under the post.",
      identifier: "FollowUpCapabilities",
    })
  ).annotateKey({
    description:
      "The parts a post may have there after its first. Null when the platform, or this server, takes a post alone: a post with more parts is refused there when it is scheduled (`tooManyParts`).",
  }),
  livePost: Schema.Struct({
    edit: Schema.Boolean.annotateKey({
      description:
        "Whether Peal can replace the text of a post once it is live there. Not offered yet.",
    }),
    editBlockedBy: Schema.optionalKey(LivePostBlockerSchema).annotateKey({
      description: "Why `edit` is false, when Peal knows.",
    }),
    unpublish: Schema.Boolean.annotateKey({
      description:
        "Whether Peal can delete a post from the platform once it is live there, every part of it.",
    }),
    unpublishBlockedBy: Schema.optionalKey(LivePostBlockerSchema).annotateKey({
      description: "Why `unpublish` is false, when Peal knows.",
    }),
  })
    .annotate({
      description:
        "What Peal can do to a post once it is live on a platform: delete it, or replace its text.",
      identifier: "LivePostCapabilities",
    })
    .annotateKey({
      description: "What Peal can do to a post once it is live there.",
    }),
  lookups: Schema.Array(LookupDescriptionSchema).annotateKey({
    description:
      "What the platform tells about an account, for the options that refer to it. Run one with `channels.lookups.run`.",
  }),
  media: MediaCapabilitiesSchema.annotateKey({
    description: "What a feed post takes of images and videos there.",
  }),
  options: Schema.Struct({
    constraints: Schema.Array(OptionConstraintSchema).annotateKey({
      description: "The rules between the options.",
    }),
    fields: Schema.Array(FieldDescriptionSchema).annotateKey({
      description: "The options a post takes there, field by field.",
    }),
  }).annotateKey({
    description:
      "The fields of a draft's `options` on a channel of this platform, and the rules between them. Both empty where the platform takes no options.",
  }),
  platform: PlatformSchema.annotateKey({
    description: "The platform described.",
  }),
  poll: Schema.optionalKey(
    Schema.Struct({
      choiceLimit: TextLimitSchema.annotateKey({
        description: "The limit on each choice's text.",
      }),
      durationMinutes: Schema.NullOr(
        Schema.Struct({
          maximum: Schema.Int.annotateKey({
            description: "The longest a poll stays open, in minutes.",
          }),
          minimum: Schema.Int.annotateKey({
            description: "The shortest a poll stays open, in minutes.",
          }),
        })
      ).annotateKey({
        description:
          "How long a poll may stay open, in minutes. Null when the platform decides, whatever the post asks.",
      }),
      maxChoices: Schema.Int.annotateKey({
        description: "The most choices a poll offers.",
      }),
      minChoices: Schema.Int.annotateKey({
        description: "The fewest choices a poll offers.",
      }),
      multipleChoice: Schema.Boolean.annotateKey({
        description: "Whether a poll may take several picks.",
      }),
    }).annotate({
      description:
        "The poll a post may ask on a platform with its first part, whose text is the question. A poll never goes beside a file.",
      identifier: "PollCapabilities",
    })
  ).annotateKey({
    description:
      "The poll a post may ask there with its first part. Left out where Peal sends no poll: a post asking one is refused there (`pollNotSupported`).",
  }),
  postFormats: Schema.optionalKey(
    Schema.Array(PostFormatCapabilitiesSchema)
  ).annotateKey({
    description:
      "The kinds of post whose rules differ from a feed post's there (an Instagram story, a Facebook story or reel), each chosen by the options' `format`. Left out where the platform has none.",
  }),
  text: TextCapabilitiesSchema.annotateKey({
    description: "What the platform takes of a post's text.",
  }),
  version: Schema.Int.annotateKey({
    description: `The version of this description, ${String(capabilitiesVersion)} today. It goes up when a field changes meaning or leaves; fields, platforms, lookups and restrictions are added under the same version, so skip what you do not know.`,
  }),
}).annotate({
  description:
    "What a post on a platform may hold, as far as Peal checks it before the post goes out. The platform may refuse more.",
  identifier: "PlatformCapabilities",
});

export type PlatformCapabilities = typeof PlatformCapabilitiesSchema.Type;

export const AccountRestrictionSchema = Schema.Union([
  Schema.TaggedStruct("optionValues", {
    field: optionName("The option narrowed."),
    values: Schema.Array(Schema.String).annotateKey({
      description: "The only values the option takes on this channel.",
    }),
  }),
  Schema.TaggedStruct("optionFixed", {
    field: optionName("The yes-or-no option fixed."),
    value: Schema.Boolean.annotateKey({
      description: "The one value the option takes on this channel.",
    }),
  }),
  Schema.TaggedStruct("videoDuration", {
    maximumMs: Schema.Int.annotateKey({
      description: "The longest video the account may post, in milliseconds.",
    }),
  }),
  Schema.TaggedStruct("mediaTypesRefused", {
    contentTypes: Schema.Array(MediaContentTypeSchema).annotateKey({
      description: "The file types refused on this channel.",
    }),
  }),
  Schema.TaggedStruct("optionNeedsReconnect", {
    field: optionName(
      "The option refused until the channel is connected again, to grant what it needs."
    ),
  }),
  Schema.TaggedStruct("partsNeedReconnect", {}),
]).annotate({
  description:
    "What a channel's own account narrows in its platform's rules. `optionValues`: an option takes only some of its values. `optionFixed`: a yes-or-no option must have one value. `videoDuration`: the longest video. `mediaTypesRefused`: file types refused on the channel. `optionNeedsReconnect`: an option refused until the channel is connected again, to grant what it needs. `partsNeedReconnect`: a first comment refused until then.",
  identifier: "AccountRestriction",
});

export type AccountRestriction = typeof AccountRestrictionSchema.Type;

export const AccountUnreadReasonSchema = Schema.Literals([
  "disabled",
  "disconnected",
  "platformUnreachable",
  "rateLimited",
  "reconnect",
]).annotate({
  description:
    "Why the platform could not be asked about the account. `disabled`: the channel is turned off. `disconnected`: it was disconnected meanwhile. `platformUnreachable`: the platform did not answer. `rateLimited`: the platform asked to slow down. `reconnect`: the account must be reconnected.",
  identifier: "AccountUnreadReason",
});

export const AccountStandingSchema = Schema.Union([
  Schema.TaggedStruct("unrestricted", {}),
  Schema.TaggedStruct("read", {
    blocked: Schema.NullOr(TikTokBlockSchema).annotateKey({
      description: "Why the account cannot post now. Null when it can.",
    }),
    restrictions: Schema.Array(AccountRestrictionSchema).annotateKey({
      description: "What the account narrows in its platform's rules.",
    }),
  }),
  Schema.TaggedStruct("unread", {
    reason: AccountUnreadReasonSchema.annotateKey({
      description: "Why the platform could not be asked.",
    }),
  }),
]).annotate({
  description:
    "What is known of a channel's account beyond its platform's rules. `unrestricted`: the platform asks accounts nothing Peal reads. `read`: the platform answered, with what the account restricts and, when it cannot post now, why. `unread`: the platform could not be asked now; its rules still hold, and the account's are checked when a post is scheduled.",
  identifier: "AccountStanding",
});

export type AccountStanding = typeof AccountStandingSchema.Type;

export const ChannelCapabilitiesSchema = Schema.Struct({
  account: AccountStandingSchema.annotateKey({
    description:
      "What the channel's own account narrows, read from the platform now, or why it could not be read.",
  }),
  capabilities: PlatformCapabilitiesSchema.annotateKey({
    description: "The rules of the channel's platform.",
  }),
  channelId: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The channel's id, as `channels.list` answers it.",
  }),
}).annotate({
  description:
    "What a post on one channel may hold: its platform's rules, and what its account narrows in them.",
  identifier: "ChannelCapabilities",
});

export type ChannelCapabilities = typeof ChannelCapabilitiesSchema.Type;

/** What posts may hold, by platform and by channel. */
export class CapabilitiesApi extends HttpApiGroup.make("channels.capabilities")
  .add(
    HttpApiEndpoint.get("platforms", "/capabilities", {
      error: Forbidden,
      headers: workspaceHeaders,

      success: Schema.Array(PlatformCapabilitiesSchema),
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Describes what a post may hold on every platform, in Peal's order, whether or not the workspace has a channel there: how its text is counted and limited, the images and videos it takes, its options field by field, the lookups that answer their values, and whether Peal reads each post's counts. These are the rules Peal checks when a post is scheduled; a null limit is one Peal does not check, which the platform may still apply. Needs channel:read.",
        externalDocs: docsLink(
          "/developers#capabilities",
          "What a channel takes"
        ),
        summary: "Describe every platform",
      })
    ),
    HttpApiEndpoint.get("get", "/:channelId/capabilities", {
      error: [Forbidden, ChannelNotFound],
      headers: workspaceHeaders,
      params: { channelId: channelIdParameter },
      success: ChannelCapabilitiesSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Describes what a post on this channel may hold: its platform's capabilities, and what its own account narrows in them, read from the platform now (a TikTok creator's audiences, the interactions they turned off, their longest video). When the platform cannot be asked, `account` says why and the platform's capabilities are answered alone. Needs channel:read.",
        externalDocs: docsLink(
          "/developers#capabilities",
          "What a channel takes"
        ),
        summary: "Describe a channel",
      })
    )
  )
  .middleware(WorkspaceAccess)
  .middleware(Authentication)
  .prefix("/api/v1/channels") {}
