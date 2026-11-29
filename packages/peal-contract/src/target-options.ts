import { Schema } from "effect";

import { PlatformSchema } from "./platform.ts";
import type { Platform } from "./platform.ts";
import { maxPostTextLength, measureText } from "./post-text.ts";

// What a post says on one of its channels that only the channel's platform
// knows, tagged by `platform`. The server's options
// (src/publishing/domain/target-options.ts, and each platform's beside it)
// are the source; a test keeps the two equal. A draft may hold them
// unfinished: the platform's rules apply when the post is scheduled, and
// their violations name the option (`field`) they are about.

const nul = String.fromCodePoint(0);

// Postgres keeps no NUL character in a JSON string, and no platform takes
// one.
const OptionTextSchema = Schema.String.check(
  Schema.isMaxLength(maxPostTextLength),
  Schema.makeFilter(
    (text: string) => !text.includes(nul) && text.isWellFormed(),
    {
      expected: "text without NUL characters or unpaired surrogates",
    }
  )
);

/** The longest title YouTube takes, in characters (code points). */
export const maxYouTubeTitleLength = 100;

/**
 * The most YouTube takes of all a video's tags together, in characters:
 * commas between tags count, and a tag with a space counts the quotes
 * YouTube puts around it (`youTubeTagsLength`).
 */
export const maxYouTubeTagsLength = 500;

/** How YouTube counts a video's tags against `maxYouTubeTagsLength`. */
export const youTubeTagsLength = (tags: readonly string[]): number =>
  tags.reduce(
    (length, tag) =>
      length + measureText(tag, "codePoints") + (tag.includes(" ") ? 2 : 0),
    Math.max(tags.length - 1, 0)
  );

// A file of the workspace's library, by its id, as the media API answers
// it: a lowercase UUIDv7.
const MediaIdSchema = Schema.String.check(
  Schema.isUUID(7),
  Schema.isLowercased()
);

/**
 * The largest thumbnail of a YouTube video, in bytes: Peal's ceiling, as
 * YouTube takes 50 MB.
 */
export const maxYouTubeThumbnailByteSize = 8 * 1024 * 1024;

/** The types a YouTube thumbnail may be. */
export const youTubeThumbnailTypes = ["image/jpeg", "image/png"] as const;

export const YouTubeLicenseSchema = Schema.Literals([
  "youtube",
  "creativeCommon",
]).annotate({
  description:
    "Under which licence a YouTube video is published. `youtube`: the standard YouTube licence. `creativeCommon`: Creative Commons.",
  identifier: "YouTubeLicense",
});

export type YouTubeLicense = typeof YouTubeLicenseSchema.Type;

export const YouTubePrivacySchema = Schema.Literals([
  "public",
  "unlisted",
  "private",
]).annotate({
  description:
    "Who can watch a YouTube video. `public`: anyone. `unlisted`: anyone with its link. `private`: only the channel and the people it shares the video with.",
  identifier: "YouTubePrivacy",
});

export type YouTubePrivacy = typeof YouTubePrivacySchema.Type;

/** The `platform` field of a platform's options. */
const platformTag = <Name extends string>(name: Name) =>
  Schema.Literal(name).annotateKey({
    description: `The platform the options are for: \`${name}\`.`,
  });

export const YouTubeOptionsSchema = Schema.Struct({
  categoryId: Schema.optionalKey(OptionTextSchema).annotateKey({
    description:
      'The id of the video\'s category, as the `youtubeVideoCategories` lookup answers it: digits, such as "22".',
  }),
  containsSyntheticMedia: Schema.optionalKey(Schema.Boolean).annotateKey({
    description:
      "Whether the video holds altered or synthetic content that looks real, which YouTube labels. False when left out.",
  }),
  defaultLanguage: Schema.optionalKey(OptionTextSchema).annotateKey({
    description:
      'The language of the title and the description, as a BCP 47 tag such as "en" or "pt-BR".',
  }),
  embeddable: Schema.optionalKey(Schema.Boolean).annotateKey({
    description:
      "Whether other sites may embed the video. YouTube decides when left out.",
  }),
  license: Schema.optionalKey(YouTubeLicenseSchema).annotateKey({
    description:
      "The video's licence. YouTube decides when left out, from the channel's upload defaults.",
  }),
  madeForKids: Schema.optionalKey(Schema.Boolean).annotateKey({
    description:
      "Whether the video is made for kids, which YouTube asks of every upload. Needed to schedule.",
  }),
  notifySubscribers: Schema.optionalKey(Schema.Boolean).annotateKey({
    description:
      "Whether the channel's subscribers are told about the video. True when left out.",
  }),
  platform: platformTag("youtube"),
  privacy: Schema.optionalKey(YouTubePrivacySchema).annotateKey({
    description: "Who can watch the video. `public` when left out.",
  }),
  publicStatsViewable: Schema.optionalKey(Schema.Boolean).annotateKey({
    description:
      "Whether the video's extended statistics are public. YouTube decides when left out.",
  }),
  recordingDate: Schema.optionalKey(OptionTextSchema).annotateKey({
    description: "The day the video was recorded, as `2026-11-27`.",
  }),
  tags: Schema.optionalKey(
    Schema.Array(OptionTextSchema).check(
      Schema.isMaxLength(maxYouTubeTagsLength)
    )
  ).annotateKey({
    description: `The video's tags, without commas: ${String(maxYouTubeTagsLength)} characters at most together, the commas between them counted, and the quotes YouTube puts around a tag with a space.`,
  }),
  thumbnailMediaId: Schema.optionalKey(MediaIdSchema).annotateKey({
    description: `The id of an image of the workspace's library, JPEG or PNG, ${String(maxYouTubeThumbnailByteSize)} bytes at most, set as the thumbnail once the video is uploaded. A channel YouTube does not allow it keeps its own, and the target is published with \`thumbnailNotSet\`.`,
  }),
  title: Schema.optionalKey(OptionTextSchema).annotateKey({
    description: `The video's title: ${String(maxYouTubeTitleLength)} characters at most, without "<" or ">". Needed to schedule.`,
  }),
}).annotate({
  description:
    "How a post goes out on a YouTube channel. Scheduling needs `title` and `madeForKids`; `thumbnailMediaId` names an image of the library, set once the video is uploaded.",
  identifier: "YouTubeOptions",
});

export type YouTubeOptions = typeof YouTubeOptionsSchema.Type;

export const TikTokPrivacyLevelSchema = Schema.Literals([
  "PUBLIC_TO_EVERYONE",
  "MUTUAL_FOLLOW_FRIENDS",
  "FOLLOWER_OF_CREATOR",
  "SELF_ONLY",
]).annotate({
  description:
    "Who can see a TikTok post: everyone, the creator's mutual followers, their followers, or the creator alone. The account may offer fewer, as the `tiktokCreator` lookup says.",
  identifier: "TikTokPrivacyLevel",
});

export type TikTokPrivacyLevel = typeof TikTokPrivacyLevelSchema.Type;

/** The longest title of a TikTok photo post, in UTF-16 units. */
export const maxTikTokPhotoTitleLength = 90;

export const TikTokOptionsSchema = Schema.Struct({
  aiGenerated: Schema.optionalKey(Schema.Boolean).annotateKey({
    description:
      "Labels the post as AI-generated content. False when left out.",
  }),
  autoAddMusic: Schema.optionalKey(Schema.Boolean).annotateKey({
    description:
      "For a photo post: adds the music TikTok recommends. False when left out.",
  }),
  brandContent: Schema.optionalKey(Schema.Boolean).annotateKey({
    description:
      'A paid partnership with a third party, labelled "Paid partnership". Never with `privacyLevel` `SELF_ONLY`.',
  }),
  brandOrganic: Schema.optionalKey(Schema.Boolean).annotateKey({
    description:
      'Promotes the creator\'s own business, labelled "Promotional content".',
  }),
  commercialContent: Schema.optionalKey(Schema.Boolean).annotateKey({
    description:
      "The creator says the post promotes a brand, a product or a service: `brandOrganic`, `brandContent` or both then say whose.",
  }),
  disableComment: Schema.optionalKey(Schema.Boolean).annotateKey({
    description:
      "Turns comments off. Comments are off when left out, until the creator turns them on.",
  }),
  disableDuet: Schema.optionalKey(Schema.Boolean).annotateKey({
    description:
      "Turns Duets off. Duets are off when left out, until the creator turns them on.",
  }),
  disableStitch: Schema.optionalKey(Schema.Boolean).annotateKey({
    description:
      "Turns Stitches off. Stitches are off when left out, until the creator turns them on.",
  }),
  photoCoverIndex: Schema.optionalKey(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
  ).annotateKey({
    description:
      "For a photo post: the place of its cover among its photos, from 0. The first when left out.",
  }),
  photoTitle: Schema.optionalKey(OptionTextSchema).annotateKey({
    description: `For a photo post: its title, ${String(maxTikTokPhotoTitleLength)} UTF-16 units at most. None when left out; the post's text is its description.`,
  }),
  platform: platformTag("tiktok"),
  privacyLevel: Schema.optionalKey(TikTokPrivacyLevelSchema).annotateKey({
    description:
      "Who can see the post. Needed to schedule, with no default: the creator chooses.",
  }),
  videoCoverTimestampMs: Schema.optionalKey(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
  ).annotateKey({
    description:
      "For a video: the frame used as its cover, in milliseconds from its start, within the video. The first frame when left out.",
  }),
}).annotate({
  description:
    "How a post goes out on a TikTok account. Scheduling needs `privacyLevel`; `videoCoverTimestampMs` is for a video, `photoTitle`, `autoAddMusic` and `photoCoverIndex` for photos.",
  identifier: "TikTokOptions",
});

export type TikTokOptions = typeof TikTokOptionsSchema.Type;

/** The longest title Pinterest takes, in characters (code points). */
export const maxPinterestTitleLength = 100;

/** The longest link Pinterest takes, in characters (code points). */
export const maxPinterestLinkLength = 2048;

export const PinterestOptionsSchema = Schema.Struct({
  boardId: Schema.optionalKey(OptionTextSchema).annotateKey({
    description:
      "The id of the board the Pin is saved to, as the `pinterestBoards` lookup answers it: digits. Needed to schedule.",
  }),
  boardSectionId: Schema.optionalKey(OptionTextSchema).annotateKey({
    description:
      "The id of a section of that board, as the `pinterestBoardSections` lookup answers it.",
  }),
  coverSecond: Schema.optionalKey(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
  ).annotateKey({
    description:
      "The second of a video its cover is taken at. 0, the first frame, when left out; the last frame when the video is shorter.",
  }),
  dominantColor: Schema.optionalKey(OptionTextSchema).annotateKey({
    description:
      'The colour Pinterest shows while the image loads, as "#6E7874".',
  }),
  link: Schema.optionalKey(OptionTextSchema).annotateKey({
    description: `Where people land when they click the Pin: an http or https address of ${String(maxPinterestLinkLength)} characters at most.`,
  }),
  platform: platformTag("pinterest"),
  title: Schema.optionalKey(OptionTextSchema).annotateKey({
    description: `The Pin's title, ${String(maxPinterestTitleLength)} characters at most.`,
  }),
}).annotate({
  description:
    "How a post goes out on a Pinterest account, as a Pin: its description is the post's text, and its alt text the first file's. Scheduling needs `boardId`.",
  identifier: "PinterestOptions",
});

export type PinterestOptions = typeof PinterestOptionsSchema.Type;

export const GoogleBusinessPostTypeSchema = Schema.Literals([
  "standard",
  "event",
  "offer",
]).annotate({
  description:
    "What kind of post goes out on a Google Business Profile location: a `standard` update, an `event` or an `offer`.",
  identifier: "GoogleBusinessPostType",
});

export type GoogleBusinessPostType = typeof GoogleBusinessPostTypeSchema.Type;

export const GoogleBusinessCallToActionSchema = Schema.Literals([
  "book",
  "order",
  "shop",
  "learnMore",
  "signUp",
  "call",
]).annotate({
  description:
    "The button under a Google Business Profile post. Every one opens `callToActionUrl`, except `call`, which rings the location's own number.",
  identifier: "GoogleBusinessCallToAction",
});

export type GoogleBusinessCallToAction =
  typeof GoogleBusinessCallToActionSchema.Type;

/**
 * The longest title of a Google Business Profile event or offer, in
 * characters (code points).
 */
export const maxGoogleBusinessTitleLength = 58;

/**
 * A day and a time on a Google Business Profile location's own clock, to
 * the minute, as `2026-11-27T09:00`.
 */
export const googleBusinessLocalTimePattern =
  /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})T(?<hours>\d{2}):(?<minutes>\d{2})$/u;

export const GoogleBusinessOptionsSchema = Schema.Struct({
  callToAction: Schema.optionalKey(
    GoogleBusinessCallToActionSchema
  ).annotateKey({
    description:
      "The button under a standard post or an event. An offer shows Google's own.",
  }),
  callToActionUrl: Schema.optionalKey(OptionTextSchema).annotateKey({
    description:
      "The http or https address the button opens. Needed with every button except `call`, which takes none.",
  }),
  couponCode: Schema.optionalKey(OptionTextSchema).annotateKey({
    description: "An offer's code, usable in store or online.",
  }),
  endsAt: Schema.optionalKey(OptionTextSchema).annotateKey({
    description:
      "When an event or an offer ends, after `startsAt`, on the location's own clock, to the minute, as `2026-11-27T18:00`.",
  }),
  platform: platformTag("googleBusiness"),
  postType: Schema.optionalKey(GoogleBusinessPostTypeSchema).annotateKey({
    description: "What kind of post goes out. `standard` when left out.",
  }),
  redeemUrl: Schema.optionalKey(OptionTextSchema).annotateKey({
    description: "The http or https address an offer is redeemed at.",
  }),
  startsAt: Schema.optionalKey(OptionTextSchema).annotateKey({
    description:
      "When an event or an offer starts, on the location's own clock, to the minute, as `2026-11-27T09:00`.",
  }),
  terms: Schema.optionalKey(OptionTextSchema).annotateKey({
    description: "An offer's terms and conditions.",
  }),
  title: Schema.optionalKey(OptionTextSchema).annotateKey({
    description: `An event's or an offer's name, ${String(maxGoogleBusinessTitleLength)} characters at most.`,
  }),
}).annotate({
  description:
    "How a post goes out on a Google Business Profile location: its description is the post's text. An `event` or an `offer` needs `title`, `startsAt` and `endsAt`, on the location's own clock; only an `offer` takes `couponCode`, `redeemUrl` and `terms`.",
  identifier: "GoogleBusinessOptions",
});

export type GoogleBusinessOptions = typeof GoogleBusinessOptionsSchema.Type;

export const LinkedInVisibilitySchema = Schema.Literals([
  "public",
  "connections",
  "loggedIn",
]).annotate({
  description:
    "Who sees a LinkedIn post. `public`: anyone. `connections`: the member's connections, for a member's profile. `loggedIn`: anyone signed in to LinkedIn.",
  identifier: "LinkedInVisibility",
});

export type LinkedInVisibility = typeof LinkedInVisibilitySchema.Type;

/** The longest title of a LinkedIn document Peal takes, in characters. */
export const maxLinkedInDocumentTitleLength = 400;

/** The longest title of a LinkedIn link Peal takes, in characters. */
export const maxLinkedInLinkTitleLength = 400;

/** The longest description of a LinkedIn link Peal takes, in characters. */
export const maxLinkedInLinkDescriptionLength = 4000;

/** The longest address of a LinkedIn link Peal takes, in characters. */
export const maxLinkedInLinkUrlLength = 2000;

/** The most pages one LinkedIn post names. */
export const maxLinkedInMentions = 30;

/** The longest name a mention holds, in UTF-16 code units. */
export const maxLinkedInMentionNameLength = 200;

export const LinkedInMentionSchema = Schema.Struct({
  name: Schema.String.check(
    Schema.isMaxLength(maxLinkedInMentionNameLength),
    Schema.makeFilter(
      (text: string) => !text.includes(nul) && text.isWellFormed(),
      {
        expected: "text without NUL characters or unpaired surrogates",
      }
    )
  ).annotateKey({
    description: `The page's full name, exactly as the \`linkedinOrganizations\` lookup answers it, ${String(maxLinkedInMentionNameLength)} UTF-16 code units at most.`,
  }),
  urn: Schema.String.check(Schema.isMaxLength(64)).annotateKey({
    description:
      "The page's URN, `urn:li:organization:<id>`, 64 characters at most.",
  }),
}).annotate({
  description:
    "A company page a LinkedIn post names. LinkedIn links it where the post's text holds `@` followed by its name.",
  identifier: "LinkedInMention",
});

export type LinkedInMention = typeof LinkedInMentionSchema.Type;

export const LinkedInOptionsSchema = Schema.Struct({
  disableReshare: Schema.optionalKey(Schema.Boolean).annotateKey({
    description: "Keeps others from resharing the post.",
  }),
  documentTitle: Schema.optionalKey(OptionTextSchema).annotateKey({
    description: `The title of the document the post shows, ${String(maxLinkedInDocumentTitleLength)} characters at most.`,
  }),
  linkDescription: Schema.optionalKey(OptionTextSchema).annotateKey({
    description: `The description of the link the post shows, ${String(maxLinkedInLinkDescriptionLength)} characters at most.`,
  }),
  linkTitle: Schema.optionalKey(OptionTextSchema).annotateKey({
    description: `The title of the link the post shows, ${String(maxLinkedInLinkTitleLength)} characters at most. Needed with \`linkUrl\`.`,
  }),
  linkUrl: Schema.optionalKey(OptionTextSchema).annotateKey({
    description: `The address of a link the post shows, ${String(maxLinkedInLinkUrlLength)} characters at most.`,
  }),
  mentions: Schema.optionalKey(
    Schema.Array(LinkedInMentionSchema).check(
      Schema.isMaxLength(maxLinkedInMentions)
    )
  ).annotateKey({
    description: `The company pages the post names, ${String(maxLinkedInMentions)} at most.`,
  }),
  platform: platformTag("linkedin"),
  visibility: Schema.optionalKey(LinkedInVisibilitySchema).annotateKey({
    description: "Who sees the post.",
  }),
}).annotate({
  description:
    "How a post goes out on a LinkedIn profile or company page: its commentary is the post's text. Scheduling needs none of them; a link (`linkUrl`) needs its `linkTitle`.",
  identifier: "LinkedInOptions",
});

export type LinkedInOptions = typeof LinkedInOptionsSchema.Type;

/**
 * The longest content warning Peal takes on a Mastodon post, in characters
 * (code points): Peal's ceiling. Mastodon counts the warning in the
 * post's character limit with the text (`countedText`).
 */
export const maxMastodonContentWarningLength = 500;

export const MastodonVisibilitySchema = Schema.Literals([
  "public",
  "unlisted",
  "private",
]).annotate({
  description:
    "Who sees a Mastodon post. `public`: everyone, on the public timelines. `unlisted`: everyone, off the public timelines. `private`: the account's followers. A private mention (`direct`) is not offered.",
  identifier: "MastodonVisibility",
});

export type MastodonVisibility = typeof MastodonVisibilitySchema.Type;

export const MastodonQuotePolicySchema = Schema.Literals([
  "public",
  "followers",
  "nobody",
]).annotate({
  description:
    "Who may quote a Mastodon post: anyone, the account's followers, or nobody.",
  identifier: "MastodonQuotePolicy",
});

export type MastodonQuotePolicy = typeof MastodonQuotePolicySchema.Type;

export const MastodonOptionsSchema = Schema.Struct({
  contentWarning: Schema.optionalKey(OptionTextSchema).annotateKey({
    description: `A warning shown before the text, which is folded behind it: one line of ${String(maxMastodonContentWarningLength)} characters at most, counted in the text's limit.`,
  }),
  language: Schema.optionalKey(OptionTextSchema).annotateKey({
    description:
      'The language of the text: an ISO 639-1 code, two or three lower-case letters, as "fr". The account\'s default posting language when left out.',
  }),
  platform: platformTag("mastodon"),
  quotePolicy: Schema.optionalKey(MastodonQuotePolicySchema).annotateKey({
    description:
      "Who may quote the post, taken only with `visibility` `public` or `unlisted`. The account's own default when left out. Servers before Mastodon 4.5 ignore it.",
  }),
  sensitive: Schema.optionalKey(Schema.Boolean).annotateKey({
    description:
      "Marks the post and its media as sensitive. The account's default when left out; a content warning marks it sensitive whatever this says.",
  }),
  visibility: Schema.optionalKey(MastodonVisibilitySchema).annotateKey({
    description: "Who sees the post. The account's own default when left out.",
  }),
}).annotate({
  description:
    "How a post goes out on a Mastodon account, on every part of a thread: its status is the post's text. Scheduling needs none of them; a content warning counts in the text's limit.",
  identifier: "MastodonOptions",
});

export type MastodonOptions = typeof MastodonOptionsSchema.Type;

/** The most languages a Bluesky post names. */
export const maxBlueskyLanguages = 3;

export const BlueskyContentLabelSchema = Schema.Literals([
  "sexual",
  "nudity",
  "porn",
  "graphic-media",
]).annotate({
  description:
    "A label the author puts on what a Bluesky post shows. A part without media is sent without it.",
  identifier: "BlueskyContentLabel",
});

export type BlueskyContentLabel = typeof BlueskyContentLabelSchema.Type;

export const BlueskyRepliesSchema = Schema.Literals([
  "everyone",
  "nobody",
  "limited",
]).annotate({
  description:
    "Who may reply to a Bluesky thread: `everyone`, `nobody`, or those its `reply…` options name (`limited`).",
  identifier: "BlueskyReplies",
});

export type BlueskyReplies = typeof BlueskyRepliesSchema.Type;

export const BlueskyOptionsSchema = Schema.Struct({
  contentLabel: Schema.optionalKey(BlueskyContentLabelSchema).annotateKey({
    description: "Labels the media of each part that has any.",
  }),
  disableQuotes: Schema.optionalKey(Schema.Boolean).annotateKey({
    description:
      "Keeps each part from being quoted. False when left out. Needs the channel to have granted its scope.",
  }),
  languages: Schema.optionalKey(
    Schema.Array(OptionTextSchema).check(
      Schema.isMaxLength(maxBlueskyLanguages)
    )
  ).annotateKey({
    description: `The languages of the text: ${String(maxBlueskyLanguages)} BCP 47 tags at most, as "en" or "pt-BR".`,
  }),
  platform: platformTag("bluesky"),
  replies: Schema.optionalKey(BlueskyRepliesSchema).annotateKey({
    description:
      "Who may reply to the thread. `everyone` when left out; any other value needs the channel to have granted its scope.",
  }),
  replyFollowers: Schema.optionalKey(Schema.Boolean).annotateKey({
    description: "With `replies` `limited`: the author's followers may reply.",
  }),
  replyFollowing: Schema.optionalKey(Schema.Boolean).annotateKey({
    description:
      "With `replies` `limited`: the accounts the author follows may reply.",
  }),
  replyMentioned: Schema.optionalKey(Schema.Boolean).annotateKey({
    description:
      "With `replies` `limited`: the accounts the post mentions may reply.",
  }),
}).annotate({
  description:
    "How a post goes out on a Bluesky account: its record's text is the post's text. Who may reply is the thread's; the others apply to every part. Scheduling needs none of them; `replies` `limited` needs one of `replyFollowers`, `replyFollowing` and `replyMentioned`, and the two gates (`replies`, `disableQuotes`) a channel connected since Peal asks for their scopes.",
  identifier: "BlueskyOptions",
});

export type BlueskyOptions = typeof BlueskyOptionsSchema.Type;

/** The longest topic a Threads post takes, in characters (code points). */
export const maxThreadsTopicTagLength = 50;

/**
 * The longest link a Threads post's attachment takes, in characters (code
 * points): Peal's ceiling.
 */
export const maxThreadsLinkLength = 2048;

export const ThreadsReplyControlSchema = Schema.Literals([
  "everyone",
  "accounts_you_follow",
  "mentioned_only",
  "parent_post_author_only",
  "followers_only",
]).annotate({
  description:
    "Who may reply to a Threads post: everyone, the accounts the author follows, the accounts the post mentions, the author of the post replied to, or the author's followers.",
  identifier: "ThreadsReplyControl",
});

export type ThreadsReplyControl = typeof ThreadsReplyControlSchema.Type;

export const ThreadsOptionsSchema = Schema.Struct({
  linkAttachment: Schema.optionalKey(OptionTextSchema).annotateKey({
    description: `The https address Threads previews under a post of text alone, ${String(maxThreadsLinkLength)} characters at most. Refused on a post with media.`,
  }),
  platform: platformTag("threads"),
  replyControl: Schema.optionalKey(ThreadsReplyControlSchema).annotateKey({
    description: "Who may reply to the post. `everyone` when left out.",
  }),
  topicTag: Schema.optionalKey(OptionTextSchema).annotateKey({
    description: `The post's one topic: ${String(maxThreadsTopicTagLength)} characters at most, without "." or "&".`,
  }),
}).annotate({
  description:
    "How a post goes out on a Threads account. Scheduling needs none of them; `linkAttachment` is for a post without media.",
  identifier: "ThreadsOptions",
});

export type ThreadsOptions = typeof ThreadsOptionsSchema.Type;

export const XReplySettingsSchema = Schema.Literals([
  "following",
  "mentionedUsers",
  "subscribers",
  "verified",
]).annotate({
  description:
    "Who may reply to an X post besides its author: the accounts it follows, the accounts the post mentions, its subscribers, or verified accounts.",
  identifier: "XReplySettings",
});

export type XReplySettings = typeof XReplySettingsSchema.Type;

export const XOptionsSchema = Schema.Struct({
  communityId: Schema.optionalKey(OptionTextSchema).annotateKey({
    description:
      "The id of the community the post goes to, as X gives it: digits.",
  }),
  madeWithAi: Schema.optionalKey(Schema.Boolean).annotateKey({
    description:
      "Discloses AI-generated media, on each part with media. False when left out.",
  }),
  paidPartnership: Schema.optionalKey(Schema.Boolean).annotateKey({
    description:
      "Labels every part of the post as a paid promotion. False when left out.",
  }),
  platform: platformTag("x"),
  replySettings: Schema.optionalKey(XReplySettingsSchema).annotateKey({
    description:
      "Who may reply to the post besides its author. Everyone when left out.",
  }),
  shareWithFollowers: Schema.optionalKey(Schema.Boolean).annotateKey({
    description:
      "Shows a community post on the followers' timelines too. Needs `communityId`. False when left out.",
  }),
}).annotate({
  description:
    "How a post goes out on an X account. Who may reply, the community and the sharing go with a thread's first post. Scheduling needs none of them; `shareWithFollowers` needs `communityId`.",
  identifier: "XOptions",
});

export type XOptions = typeof XOptionsSchema.Type;

/** The most collaborators an Instagram post names. */
export const maxInstagramCollaborators = 3;

/** The longest name of an Instagram reel's audio: Peal's ceiling. */
export const maxInstagramAudioNameLength = 100;

/** The largest cover image of an Instagram reel, in bytes. */
export const maxInstagramCoverByteSize = 8 * 1024 * 1024;

/** The types an Instagram reel's cover may be. */
export const instagramCoverTypes = ["image/jpeg"] as const;

export const InstagramTrialReelSchema = Schema.Literals([
  "manual",
  "performance",
]).annotate({
  description:
    "How an Instagram trial reel graduates to the account's followers: by hand (`manual`), or by its performance.",
  identifier: "InstagramTrialReel",
});

export type InstagramTrialReel = typeof InstagramTrialReelSchema.Type;

export const InstagramFormatSchema = Schema.Literals([
  "feed",
  "story",
]).annotate({
  description:
    "What kind of post goes out on an Instagram account: a `feed` post, a post of one video being a reel, or a `story`.",
  identifier: "InstagramFormat",
});

export type InstagramFormat = typeof InstagramFormatSchema.Type;

export const InstagramOptionsSchema = Schema.Struct({
  audioName: Schema.optionalKey(OptionTextSchema).annotateKey({
    description: `For a reel: the name of its audio, on one line, ${String(maxInstagramAudioNameLength)} characters at most. Instagram lets it be renamed once.`,
  }),
  collaborators: Schema.optionalKey(
    Schema.Array(OptionTextSchema).check(
      Schema.isMaxLength(maxInstagramCollaborators)
    )
  ).annotateKey({
    description: `The usernames of other accounts invited to co-author the post, ${String(maxInstagramCollaborators)} at most. Each receives an invitation, so set it only for accounts the user named.`,
  }),
  coverMediaId: Schema.optionalKey(MediaIdSchema).annotateKey({
    description: `For a reel: the id of a JPEG of the workspace's library, ${String(maxInstagramCoverByteSize)} bytes at most, as its cover. It wins over \`thumbOffsetMs\`.`,
  }),
  format: Schema.optionalKey(InstagramFormatSchema).annotateKey({
    description:
      "`story`: one image or video, shown for 24 hours, sent without the post's text. A feed post when left out or `feed`.",
  }),
  platform: platformTag("instagram"),
  shareToFeed: Schema.optionalKey(Schema.Boolean).annotateKey({
    description:
      "For a reel: shows it in the feed too, besides the Reels tab. Instagram decides when left out.",
  }),
  thumbOffsetMs: Schema.optionalKey(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
  ).annotateKey({
    description:
      "For a reel: the frame used as its cover, in milliseconds from its start. The first frame when left out.",
  }),
  trialReel: Schema.optionalKey(InstagramTrialReelSchema).annotateKey({
    description:
      "Makes the reel a trial reel, shared with non-followers first, and says how it graduates.",
  }),
}).annotate({
  description:
    "How a post goes out on an Instagram account: its caption is the post's text. Scheduling needs none of them; `format` `story` makes it a story, sent without the post's text and taking none of the other options; `shareToFeed`, `coverMediaId`, `thumbOffsetMs`, `audioName` and `trialReel` are for a post of one video (a reel), and each of `collaborators` receives an invitation.",
  identifier: "InstagramOptions",
});

export type InstagramOptions = typeof InstagramOptionsSchema.Type;

/** The longest title of a Facebook Page's video: Peal's ceiling. */
export const maxFacebookVideoTitleLength = 255;

export const FacebookFormatSchema = Schema.Literals([
  "feed",
  "story",
  "reel",
]).annotate({
  description:
    "What kind of post goes out on a Facebook Page: a `feed` post, a `story`, or a `reel`.",
  identifier: "FacebookFormat",
});

export type FacebookFormat = typeof FacebookFormatSchema.Type;

export const FacebookOptionsSchema = Schema.Struct({
  format: Schema.optionalKey(FacebookFormatSchema).annotateKey({
    description:
      "`story`: one image or video, shown for 24 hours, sent without the post's text. `reel`: one vertical video. A feed post when left out or `feed`.",
  }),
  platform: platformTag("facebook"),
  videoTitle: Schema.optionalKey(OptionTextSchema).annotateKey({
    description: `A video's title, on one line, ${String(maxFacebookVideoTitleLength)} characters at most: for a post of a video or a reel only.`,
  }),
}).annotate({
  description:
    "How a post goes out on a Facebook Page: its text is the post's text, except on a story, which is sent without it. Scheduling needs none of them; `format` makes it a `story` or a `reel`; `videoTitle` is for a post of a video or a reel.",
  identifier: "FacebookOptions",
});

export type FacebookOptions = typeof FacebookOptionsSchema.Type;

/**
 * The text a platform's character limit counts on a channel, with the
 * options the post has there: the text itself, but on Mastodon, which
 * counts a content warning with it, the warning then the text, on every
 * part. The server's `countedText` is the source.
 */
export const countedText = (
  text: string,
  options: TargetOptions | undefined
): string =>
  options?.platform === "mastodon" && options.contentWarning !== undefined
    ? `${options.contentWarning}${text}`
    : text;

/** The longest name of a Discord forum post, in characters. */
export const maxDiscordThreadNameLength = 100;

export const DiscordOptionsSchema = Schema.Struct({
  mentions: Schema.optionalKey(Schema.Boolean).annotateKey({
    description:
      "Notifies whoever the text mentions: people, roles and `@everyone`. Left out, the message notifies nobody it mentions.",
  }),
  platform: platformTag("discord"),
  silent: Schema.optionalKey(Schema.Boolean).annotateKey({
    description: "Sends the message without a notification.",
  }),
  suppressEmbeds: Schema.optionalKey(Schema.Boolean).annotateKey({
    description: "Shows no embed for the text's links.",
  }),
  threadName: Schema.optionalKey(OptionTextSchema).annotateKey({
    description: `The title of the forum post the first part opens: one line of 1 to ${String(maxDiscordThreadNameLength)} characters. A forum or media channel needs it; any other channel refuses it.`,
  }),
}).annotate({
  description:
    "How a post goes out on a Discord channel, on every part of a thread. Scheduling needs none of them; a forum channel needs a thread name.",
  identifier: "DiscordOptions",
});

export type DiscordOptions = typeof DiscordOptionsSchema.Type;

export const TelegramOptionsSchema = Schema.Struct({
  linkPreview: Schema.optionalKey(Schema.Boolean).annotateKey({
    description:
      "False sends a text alone without its link's preview; a part with media shows none whatever it says. Left out, the preview is shown.",
  }),
  platform: platformTag("telegram"),
  silent: Schema.optionalKey(Schema.Boolean).annotateKey({
    description: "Sends the message with a notification that makes no sound.",
  }),
}).annotate({
  description:
    "How a post goes out on a Telegram channel or group, on every part of a thread. Scheduling needs none of them.",
  identifier: "TelegramOptions",
});

export type TelegramOptions = typeof TelegramOptionsSchema.Type;

export const SlackOptionsSchema = Schema.Struct({
  platform: platformTag("slack"),
  unfurlLinks: Schema.optionalKey(Schema.Boolean).annotateKey({
    description:
      "True shows previews of the pages and the media the text links to. Left out, the message shows none.",
  }),
}).annotate({
  description:
    "How a post goes out on a Slack channel, on every part of a thread. Scheduling needs none of them.",
  identifier: "SlackOptions",
});

export type SlackOptions = typeof SlackOptionsSchema.Type;

export const SnapchatOptionsSchema = Schema.Struct({
  locale: Schema.optionalKey(OptionTextSchema).annotateKey({
    description:
      "The Spotlight's language and country, as Snap's `locale` takes them: `en_US`. `en_US` when left out.",
  }),
  platform: platformTag("snapchat"),
}).annotate({
  description:
    "How a post goes out on a Snapchat Public Profile, as a Spotlight whose description is the post's text. Scheduling needs none of them; `locale` is the Spotlight's language and country, as Snap's `locale` takes them (`en_US`), and `en_US` when left out.",
  identifier: "SnapchatOptions",
});

export type SnapchatOptions = typeof SnapchatOptionsSchema.Type;

export const TargetOptionsSchema = Schema.Union([
  YouTubeOptionsSchema,
  TikTokOptionsSchema,
  PinterestOptionsSchema,
  GoogleBusinessOptionsSchema,
  LinkedInOptionsSchema,
  MastodonOptionsSchema,
  BlueskyOptionsSchema,
  ThreadsOptionsSchema,
  XOptionsSchema,
  InstagramOptionsSchema,
  FacebookOptionsSchema,
  DiscordOptionsSchema,
  TelegramOptionsSchema,
  SlackOptionsSchema,
  SnapchatOptionsSchema,
]).annotate({
  description:
    "What a post says on a channel that only its platform knows, tagged by `platform`. Platforms without options take none.",
  identifier: "TargetOptions",
});

export type TargetOptions = typeof TargetOptionsSchema.Type;

/** The platforms that take options. */
export type OptionsPlatform = TargetOptions["platform"];

const isOptions = Schema.is(TargetOptionsSchema);

/** The platforms that take options, in the platforms' order. */
export const optionsPlatforms: readonly Platform[] =
  PlatformSchema.literals.filter((platform) => isOptions({ platform }));

export const ChannelOptionsSchema = Schema.Struct({
  channelId: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The channel's id, as `channels.list` answers it.",
  }),
  options: TargetOptionsSchema.annotateKey({
    description: "The options, of the channel's own platform.",
  }),
}).annotate({
  description: "The options a post is given on one of its channels.",
  identifier: "ChannelOptions",
});

export type ChannelOptions = typeof ChannelOptionsSchema.Type;
