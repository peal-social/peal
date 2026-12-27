import * as Array from "effect/Array";
import { pipe } from "effect/Function";
import * as Schema from "effect/Schema";
import { MediaAssetId } from "./Ids.ts";

// Platform-specific options for Peal's 8 social networks, tagged by `platform`.

const maxOptionTextLength = 65_536;
const nul = String.fromCodePoint(0);

const OptionTextSchema = Schema.String.check(
  Schema.isMaxLength(maxOptionTextLength),
  Schema.makeFilter((text: string) => !text.includes(nul) && text.isWellFormed(), {
    expected: "text without NUL characters or unpaired surrogates",
  }),
);

const platformTag = <Name extends string>(name: Name) =>
  Schema.Literal(name).annotateKey({
    description: `Target platform: \`${name}\`.`,
  });

// --- YouTube ---

export const maxYouTubeTitleLength = 100;
export const maxYouTubeTagsLength = 500;
export const maxYouTubeThumbnailByteSize = 50 * 1024 * 1024;
export const maxYouTubeMoviesThumbnailByteSize = 2 * 1024 * 1024;
export const youTubeThumbnailTypes = ["image/jpeg", "image/png"] as const;

export const YouTubeLicenseSchema = Schema.Literals(["youtube", "creativeCommon"]).annotate({
  description: "YouTube video licence (`youtube` or `creativeCommon`).",
  identifier: "YouTubeLicense",
});
export type YouTubeLicense = typeof YouTubeLicenseSchema.Type;

export const YouTubePrivacySchema = Schema.Literals(["public", "unlisted", "private"]).annotate({
  description: "YouTube video visibility (`public`, `unlisted`, or `private`).",
  identifier: "YouTubePrivacy",
});
export type YouTubePrivacy = typeof YouTubePrivacySchema.Type;

export const YouTubeOptionsSchema = Schema.Struct({
  categoryId: Schema.optionalKey(OptionTextSchema),
  containsSyntheticMedia: Schema.optionalKey(Schema.Boolean),
  defaultLanguage: Schema.optionalKey(OptionTextSchema),
  embeddable: Schema.optionalKey(Schema.Boolean),
  license: Schema.optionalKey(YouTubeLicenseSchema),
  madeForKids: Schema.optionalKey(Schema.Boolean),
  notifySubscribers: Schema.optionalKey(Schema.Boolean),
  platform: platformTag("youtube"),
  privacy: Schema.optionalKey(YouTubePrivacySchema),
  publicStatsViewable: Schema.optionalKey(Schema.Boolean),
  recordingDate: Schema.optionalKey(OptionTextSchema),
  tags: Schema.optionalKey(
    Schema.Array(OptionTextSchema).check(Schema.isMaxLength(maxYouTubeTagsLength)),
  ),
  thumbnailMediaId: Schema.optionalKey(MediaAssetId),
  title: Schema.optionalKey(OptionTextSchema),
}).annotate({
  description: "YouTube video and Shorts publishing options.",
  identifier: "YouTubeOptions",
});
export type YouTubeOptions = typeof YouTubeOptionsSchema.Type;

// --- TikTok ---

export const TikTokPrivacyLevelSchema = Schema.Literals([
  "PUBLIC_TO_EVERYONE",
  "MUTUAL_FOLLOW_FRIENDS",
  "FOLLOWER_OF_CREATOR",
  "SELF_ONLY",
]).annotate({
  description: "TikTok visibility level chosen explicitly by the creator.",
  identifier: "TikTokPrivacyLevel",
});
export type TikTokPrivacyLevel = typeof TikTokPrivacyLevelSchema.Type;

export const TikTokDeliveryModeSchema = Schema.Literals(["directPost", "draftInbox"]).annotate({
  description:
    "`directPost` publishes directly to TikTok; `draftInbox` sends the video to the creator's TikTok inbox so they can attach trending audio or final edits natively.",
  identifier: "TikTokDeliveryMode",
});
export type TikTokDeliveryMode = typeof TikTokDeliveryModeSchema.Type;

export const maxTikTokPhotoTitleLength = 90;

export const TikTokOptionsSchema = Schema.Struct({
  aiGenerated: Schema.optionalKey(Schema.Boolean),
  autoAddMusic: Schema.optionalKey(Schema.Boolean),
  brandContent: Schema.optionalKey(Schema.Boolean),
  brandOrganic: Schema.optionalKey(Schema.Boolean),
  commercialContent: Schema.optionalKey(Schema.Boolean),
  creatorInfoPreflightChecked: Schema.optionalKey(Schema.Boolean),
  deliveryMode: Schema.optionalKey(TikTokDeliveryModeSchema),
  disableComment: Schema.optionalKey(Schema.Boolean),
  disableDuet: Schema.optionalKey(Schema.Boolean),
  disableStitch: Schema.optionalKey(Schema.Boolean),
  photoCoverIndex: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  photoTitle: Schema.optionalKey(OptionTextSchema),
  platform: platformTag("tiktok"),
  privacyLevel: Schema.optionalKey(TikTokPrivacyLevelSchema),
  videoCoverTimestampMs: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
}).annotate({
  description:
    "TikTok publishing options supporting both Direct Post and Draft/Inbox mode with required creator disclosures.",
  identifier: "TikTokOptions",
});
export type TikTokOptions = typeof TikTokOptionsSchema.Type;

// --- LinkedIn ---

export const LinkedInVisibilitySchema = Schema.Literals([
  "public",
  "connections",
  "loggedIn",
]).annotate({
  description: "LinkedIn post visibility.",
  identifier: "LinkedInVisibility",
});
export type LinkedInVisibility = typeof LinkedInVisibilitySchema.Type;

export const maxLinkedInDocumentTitleLength = 400;
export const maxLinkedInLinkTitleLength = 400;
export const maxLinkedInLinkDescriptionLength = 4000;
export const maxLinkedInLinkUrlLength = 2000;
export const maxLinkedInMentions = 30;
export const maxLinkedInMentionNameLength = 200;

export const LinkedInMentionSchema = Schema.Struct({
  name: Schema.String.check(
    Schema.isMaxLength(maxLinkedInMentionNameLength),
    Schema.makeFilter((text: string) => !text.includes(nul) && text.isWellFormed(), {
      expected: "text without NUL characters or unpaired surrogates",
    }),
  ),
  urn: Schema.String.check(Schema.isMaxLength(64)),
}).annotate({
  description: "A LinkedIn organization page mentioned inside a post.",
  identifier: "LinkedInMention",
});
export type LinkedInMention = typeof LinkedInMentionSchema.Type;

export const LinkedInOptionsSchema = Schema.Struct({
  disableReshare: Schema.optionalKey(Schema.Boolean),
  documentTitle: Schema.optionalKey(OptionTextSchema),
  linkDescription: Schema.optionalKey(OptionTextSchema),
  linkTitle: Schema.optionalKey(OptionTextSchema),
  linkUrl: Schema.optionalKey(OptionTextSchema),
  mentions: Schema.optionalKey(
    Schema.Array(LinkedInMentionSchema).check(Schema.isMaxLength(maxLinkedInMentions)),
  ),
  platform: platformTag("linkedin"),
  visibility: Schema.optionalKey(LinkedInVisibilitySchema),
}).annotate({
  description: "LinkedIn personal profile and company page publishing options.",
  identifier: "LinkedInOptions",
});
export type LinkedInOptions = typeof LinkedInOptionsSchema.Type;

// --- Bluesky ---

export const maxBlueskyLanguages = 3;

export const BlueskyContentLabelSchema = Schema.Literals([
  "sexual",
  "nudity",
  "porn",
  "graphic-media",
]).annotate({
  description: "Self-applied content label for Bluesky media.",
  identifier: "BlueskyContentLabel",
});
export type BlueskyContentLabel = typeof BlueskyContentLabelSchema.Type;

export const BlueskyRepliesSchema = Schema.Literals(["everyone", "nobody", "limited"]).annotate({
  description: "Who may reply to a Bluesky thread.",
  identifier: "BlueskyReplies",
});
export type BlueskyReplies = typeof BlueskyRepliesSchema.Type;

export const BlueskyOptionsSchema = Schema.Struct({
  contentLabel: Schema.optionalKey(BlueskyContentLabelSchema),
  disableQuotes: Schema.optionalKey(Schema.Boolean),
  languages: Schema.optionalKey(
    Schema.Array(OptionTextSchema).check(Schema.isMaxLength(maxBlueskyLanguages)),
  ),
  platform: platformTag("bluesky"),
  replies: Schema.optionalKey(BlueskyRepliesSchema),
  replyFollowers: Schema.optionalKey(Schema.Boolean),
  replyFollowing: Schema.optionalKey(Schema.Boolean),
  replyMentioned: Schema.optionalKey(Schema.Boolean),
}).annotate({
  description: "Bluesky publishing options (threads, images, preserved link cards, reply gates).",
  identifier: "BlueskyOptions",
});
export type BlueskyOptions = typeof BlueskyOptionsSchema.Type;

// --- Threads ---

export const maxThreadsTopicTagLength = 50;
export const maxThreadsLinkLength = 2048;

export const ThreadsReplyControlSchema = Schema.Literals([
  "everyone",
  "accounts_you_follow",
  "mentioned_only",
  "parent_post_author_only",
  "followers_only",
]).annotate({
  description: "Who may reply to a Threads post.",
  identifier: "ThreadsReplyControl",
});
export type ThreadsReplyControl = typeof ThreadsReplyControlSchema.Type;

export const ThreadsOptionsSchema = Schema.Struct({
  isGhostPost: Schema.optionalKey(Schema.Boolean),
  isSpoilerMedia: Schema.optionalKey(Schema.Boolean),
  linkAttachment: Schema.optionalKey(OptionTextSchema),
  locationId: Schema.optionalKey(OptionTextSchema),
  platform: platformTag("threads"),
  replyControl: Schema.optionalKey(ThreadsReplyControlSchema),
  topicTag: Schema.optionalKey(OptionTextSchema),
}).annotate({
  description: "Threads publishing options.",
  identifier: "ThreadsOptions",
});
export type ThreadsOptions = typeof ThreadsOptionsSchema.Type;

// --- X ---

export const XReplySettingsSchema = Schema.Literals([
  "following",
  "mentionedUsers",
  "subscribers",
  "verified",
]).annotate({
  description: "Who may reply to an X post besides its author.",
  identifier: "XReplySettings",
});
export type XReplySettings = typeof XReplySettingsSchema.Type;

export const XOptionsSchema = Schema.Struct({
  communityId: Schema.optionalKey(OptionTextSchema),
  madeWithAi: Schema.optionalKey(Schema.Boolean),
  paidPartnership: Schema.optionalKey(Schema.Boolean),
  platform: platformTag("x"),
  replySettings: Schema.optionalKey(XReplySettingsSchema),
  shareWithFollowers: Schema.optionalKey(Schema.Boolean),
}).annotate({
  description: "X publishing options (threads, self-replies, reply controls, disclosures).",
  identifier: "XOptions",
});
export type XOptions = typeof XOptionsSchema.Type;

// --- Instagram ---

export const maxInstagramCollaborators = 3;
export const maxInstagramAudioNameLength = 100;
export const maxInstagramCoverByteSize = 8 * 1024 * 1024;
export const instagramCoverTypes = ["image/jpeg"] as const;

export const InstagramTrialReelSchema = Schema.Literals(["manual", "performance"]).annotate({
  description: "How an Instagram trial reel graduates to followers.",
  identifier: "InstagramTrialReel",
});
export type InstagramTrialReel = typeof InstagramTrialReelSchema.Type;

export const InstagramFormatSchema = Schema.Literals(["feed", "story"]).annotate({
  description: "Instagram post format: `feed` (image, carousel, or Reel) or `story` (photo/video).",
  identifier: "InstagramFormat",
});
export type InstagramFormat = typeof InstagramFormatSchema.Type;

export const InstagramOptionsSchema = Schema.Struct({
  audioName: Schema.optionalKey(OptionTextSchema),
  collaborators: Schema.optionalKey(
    Schema.Array(OptionTextSchema).check(Schema.isMaxLength(maxInstagramCollaborators)),
  ),
  coverMediaId: Schema.optionalKey(MediaAssetId),
  format: Schema.optionalKey(InstagramFormatSchema),
  platform: platformTag("instagram"),
  shareToFeed: Schema.optionalKey(Schema.Boolean),
  thumbOffsetMs: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  trialReel: Schema.optionalKey(InstagramTrialReelSchema),
}).annotate({
  description: "Instagram feed, carousel, Reels, and Stories publishing options.",
  identifier: "InstagramOptions",
});
export type InstagramOptions = typeof InstagramOptionsSchema.Type;

// --- Facebook ---

export const maxFacebookVideoTitleLength = 255;

export const FacebookFormatSchema = Schema.Literals(["feed", "story", "reel"]).annotate({
  description: "Facebook Page post format: `feed`, `story`, or `reel`.",
  identifier: "FacebookFormat",
});
export type FacebookFormat = typeof FacebookFormatSchema.Type;

export const FacebookOptionsSchema = Schema.Struct({
  format: Schema.optionalKey(FacebookFormatSchema),
  platform: platformTag("facebook"),
  videoTitle: Schema.optionalKey(OptionTextSchema),
}).annotate({
  description: "Facebook Page feed, story, and reel publishing options.",
  identifier: "FacebookOptions",
});
export type FacebookOptions = typeof FacebookOptionsSchema.Type;

// --- Union ---

export const TargetOptionsSchema = Schema.Union([
  LinkedInOptionsSchema,
  XOptionsSchema,
  InstagramOptionsSchema,
  FacebookOptionsSchema,
  TikTokOptionsSchema,
  YouTubeOptionsSchema,
  ThreadsOptionsSchema,
  BlueskyOptionsSchema,
]).annotate({
  description: "Platform-specific publishing options for any of Peal's 8 social platforms.",
  identifier: "TargetOptions",
});
export type TargetOptions = typeof TargetOptionsSchema.Type;

/** The image a network shows as the cover of a video, chosen in the target's options. */
export const coverMediaIdOf = (options: TargetOptions | undefined): MediaAssetId | undefined => {
  if (options?.platform === "instagram") {
    return options.coverMediaId;
  }

  return options?.platform === "youtube" ? options.thumbnailMediaId : undefined;
};

// --- Options Peal doesn't send yet ---

type OptionName<Platform extends TargetOptions["platform"]> = Exclude<
  keyof Extract<TargetOptions, { readonly platform: Platform }>,
  "platform"
>;

export type UnsentTargetOptions = {
  readonly [Platform in TargetOptions["platform"]]: ReadonlyArray<OptionName<Platform>>;
};

/**
 * Options in the contract that no adapter sends to its network. New posts can't use them, so a post
 * never goes out without something its author asked for. Remove a name here once its adapter sends
 * it. `target-options-coverage.test.ts` in `@peal/server` keeps this list and the adapters in step.
 */
export const unsentTargetOptions: UnsentTargetOptions = {
  bluesky: [],
  facebook: [],
  instagram: [],
  linkedin: [],
  threads: [],
  tiktok: [],
  x: [],
  youtube: [],
};

/** The options a server refuses, given the permissions its apps have. */
export const unsentOptionsWith = (granted: {
  /** Tagging a place needs a permission Meta gives to each app on its own. */
  readonly threadsLocationTagging: boolean;
}): UnsentTargetOptions => ({
  ...unsentTargetOptions,
  threads: granted.threadsLocationTagging ? [] : ["locationId"],
});

export interface UnsentOption {
  readonly message: string;
  readonly option: string;
}

/** The options set here that would not reach the network, each with what to tell the caller. */
export const unsentOptionsIn = (
  options: TargetOptions | undefined,
  unsentByPlatform: UnsentTargetOptions = unsentTargetOptions,
): readonly UnsentOption[] => {
  if (options === undefined) {
    return [];
  }
  const unsent: readonly string[] = unsentByPlatform[options.platform];

  return pipe(
    unsent,
    Array.filter((option) => option in options),
    Array.map((option) => ({
      message: `Peal can't send the ${options.platform} option \`${option}\` yet. Remove it, or the post would go out without it.`,
      option,
    })),
  );
};
