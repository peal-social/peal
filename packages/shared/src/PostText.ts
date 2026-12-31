import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import { pipe } from "effect/Function";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { CalendarDay } from "./CalendarDay.ts";
import type { MediaType, SocialPlatform } from "./Platforms.ts";
import { mediaKindOf } from "./Platforms.ts";
import type {
  BlueskyOptions,
  InstagramOptions,
  LinkedInMention,
  LinkedInOptions,
  TargetOptions,
  ThreadsOptions,
  TikTokOptions,
  XOptions,
} from "./TargetOptions.ts";
import {
  maxInstagramAudioNameLength,
  maxLinkedInLinkDescriptionLength,
  maxLinkedInLinkTitleLength,
  maxLinkedInLinkUrlLength,
  maxThreadsLinkLength,
  maxThreadsTopicTagLength,
  maxTikTokPhotoTitleLength,
} from "./TargetOptions.ts";
import { xLinksIn } from "./XLinks.ts";

export { xLinksIn, type XLink } from "./XLinks.ts";

/** Maximum text stored on a post part, in UTF-16 code units. */
export const maxPostTextLength = 65_536;

/** Maximum alt text length stored on an attachment. */
export const maxAltTextLength = 5000;

/** Maximum media attachments on a single post part. */
export const maxMediaPerPost = 35;

/** Maximum follow-up parts after the first part (25 parts total). */
export const maxFollowUps = 24;

/** Maximum parts of one post: the first part and its follow-ups. */
export const maxPostParts = maxFollowUps + 1;

/** Maximum accounts one post is sent to. */
export const maxPostTargets = 100;

/** Maximum delay before a follow-up part, in seconds (24 hours). */
export const maxPartDelaySeconds = 86_400;

export const TextUnitSchema = Schema.Literals([
  "graphemes",
  "codePoints",
  "utf8Bytes",
  "emojiBytes",
  "utf16Units",
  "weighted",
]).annotate({
  description: "How a social platform measures text length.",
  identifier: "TextUnit",
});
export type TextUnit = typeof TextUnitSchema.Type;

const graphemes = new Intl.Segmenter("und", { granularity: "grapheme" });

const isPureAscii = (text: string): boolean => {
  for (let index = 0; index < text.length; index += 1) {
    if (text.charCodeAt(index) >= 0x80) {
      return false;
    }
  }

  return true;
};

const countGraphemes = (text: string): number => {
  let crlfCount = 0;
  let ascii = true;

  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);

    if (code >= 0x80) {
      ascii = false;
      break;
    }

    if (code === 0x0d && index + 1 < text.length && text.charCodeAt(index + 1) === 0x0a) {
      crlfCount += 1;
    }
  }

  if (ascii) {
    return text.length - crlfCount;
  }

  let count = 0;

  for (const _segment of graphemes.segment(text)) {
    count += 1;
  }

  return count;
};

const countCodePoints = (text: string): number => {
  let count = 0;

  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);

    if (
      code >= 0xd800 &&
      code <= 0xdbff &&
      index + 1 < text.length &&
      text.charCodeAt(index + 1) >= 0xdc00 &&
      text.charCodeAt(index + 1) <= 0xdfff
    ) {
      index += 1;
    }

    count += 1;
  }

  return count;
};

const utf8Length = (codePoint: number): number => {
  if (codePoint < 0x80) {
    return 1;
  }

  if (codePoint < 0x800) {
    return 2;
  }

  return codePoint < 0x1_00_00 ? 3 : 4;
};

const codePointWeight = (codePoint: number): number =>
  codePoint <= 4351 ||
  (codePoint >= 8192 && codePoint <= 8205) ||
  (codePoint >= 8208 && codePoint <= 8223) ||
  (codePoint >= 8242 && codePoint <= 8247)
    ? 1
    : 2;

/** Fixed weighted character cost X assigns to every link. */
export const weightedLinkLength = 23;

const emojiWeight = 2;
const singleEmoji = /^\p{RGI_Emoji}$/v;
const allEmojis = /\p{RGI_Emoji}|[#*0-9]\u20E3/gv;

const codePointsWeightRange = (text: string, start: number, end: number): number => {
  let weight = 0;

  for (let index = start; index < end;) {
    const cp = text.codePointAt(index) ?? 0;

    weight += codePointWeight(cp);
    index += cp > 0xffff ? 2 : 1;
  }

  return weight;
};

const weightOf = (text: string): number => {
  if (isPureAscii(text)) {
    return text.length;
  }

  let length = 0;
  let from = 0;

  for (const match of text.matchAll(allEmojis)) {
    length += codePointsWeightRange(text, from, match.index) + emojiWeight;
    from = match.index + match[0].length;
  }

  return length + codePointsWeightRange(text, from, text.length);
};

const weightedLength = (text: string): number => {
  if (isPureAscii(text)) {
    if (!text.includes(".")) {
      return text.length;
    }

    let length = text.length;

    for (const link of xLinksIn(text)) {
      length += weightedLinkLength - (link.end - link.start);
    }

    return length;
  }

  const normalized = text.normalize("NFC");
  let length = 0;
  let from = 0;

  for (const link of xLinksIn(normalized)) {
    length += weightOf(normalized.slice(from, link.start)) + weightedLinkLength;
    from = link.end;
  }

  return length + weightOf(normalized.slice(from));
};

const utf8BytesOf = (text: string): number => {
  let bytes = 0;

  for (let index = 0; index < text.length;) {
    const cp = text.codePointAt(index) ?? 0;

    bytes += utf8Length(cp);
    index += cp > 0xffff ? 2 : 1;
  }

  return bytes;
};

const emojiBytesLength = (text: string): number => {
  if (isPureAscii(text)) {
    return text.length;
  }

  let length = 0;

  for (const { segment } of graphemes.segment(text)) {
    if (segment.length === 1 && segment.charCodeAt(0) < 0x80) {
      length += 1;
    } else if (singleEmoji.test(segment)) {
      length += utf8BytesOf(segment);
    } else {
      length += countCodePoints(segment);
    }
  }

  return length;
};

const measures: Readonly<Record<TextUnit, (text: string) => number>> = {
  codePoints: countCodePoints,
  emojiBytes: emojiBytesLength,
  graphemes: countGraphemes,
  utf16Units: (text) => text.length,
  utf8Bytes: utf8BytesOf,
  weighted: weightedLength,
};

/** Measures `text` in the specified `TextUnit`. */
export const measureText = (text: string, unit: TextUnit): number => measures[unit](text);

const hashtags = /(?<![\p{L}\p{N}_&#])#[\p{L}\p{N}_]*\p{L}[\p{L}\p{N}_]*/gu;
const mentions = /(?<![\p{L}\p{N}_@])@[\p{L}\p{N}_.]*[\p{L}\p{N}_]/gu;

export const countHashtags = (text: string): number => {
  if (!text.includes("#")) {
    return 0;
  }

  let count = 0;

  for (const _match of text.matchAll(hashtags)) {
    count += 1;
  }

  return count;
};

export const countMentions = (text: string): number => {
  if (!text.includes("@")) {
    return 0;
  }

  let count = 0;

  for (const _match of text.matchAll(mentions)) {
    count += 1;
  }

  return count;
};

export const countLinks = (text: string): number => {
  const links = xLinksIn(text);

  if (links.length <= 1) {
    return links.length;
  }

  const seen = new Set<string>();

  for (const link of links) {
    seen.add(link.url);
  }

  return seen.size;
};

/**
 * True when an X post or self-reply contains at least one link detected by X
 * (used by the X API `$0.20` link-post cost guardrail).
 */
export const hasXLink = (text: string): boolean => xLinksIn(text).length > 0;

export interface TextLimit {
  readonly maximum: number;
  readonly unit: TextUnit;
}

export interface AspectRatioRange {
  readonly maximum: number;
  readonly minimum: number;
}

export interface SideRange {
  readonly maximum: number;
  readonly minimum: number;
}

export interface FormatLimits {
  readonly aspectRatio?: AspectRatioRange;
  readonly maxByteSize?: number;
  readonly maxDurationMs?: number;
  readonly maxMediaWith?: number;
  readonly maxPixels?: number;
  readonly minByteSize?: number;
  readonly minDurationMs?: number;
  readonly sideRange?: SideRange;
}

export interface MediaRules {
  readonly formats: Readonly<Partial<Record<MediaType, FormatLimits>>>;
  readonly maxAltTextLength?: number;
  readonly maxVideos?: number;
  readonly mixesKinds: boolean;
  readonly showsAltText: boolean;
}

export type FollowUpKind = "comment" | "thread";

export interface CommentRules {
  readonly needs?: "pageAdministrator";
  readonly textLimits: readonly TextLimit[];
}

export interface FollowUpRules {
  readonly comment?: CommentRules;
  readonly kind: FollowUpKind;
  readonly maximum: number;
}

export type PollDuration =
  | {
      readonly _tag: "range";
      readonly maximumMinutes: number;
      readonly minimumMinutes: number;
    }
  | { readonly _tag: "platformDecides" };

export interface PollRules {
  readonly choiceLimit: TextLimit;
  readonly duration: PollDuration;
  readonly maxChoices: number;
  readonly minChoices: number;
  readonly multipleChoice: boolean;
}

export interface PostFormatRules {
  readonly followUps?: FollowUpRules;
  readonly maxMedia?: number;
  readonly media?: MediaRules;
  readonly mediaRequired: boolean;
  readonly sendsText: boolean;
}

export interface PlatformRules {
  readonly followUps?: FollowUpRules;
  readonly forbiddenCharacters?: readonly string[];
  readonly maxHashtags?: number;
  readonly maxLinks?: number;
  readonly maxMedia?: number;
  readonly maxMentions?: number;
  readonly media?: MediaRules;
  readonly mediaRequired: boolean;
  readonly poll?: PollRules;
  readonly postFormats?: Readonly<Record<string, PostFormatRules>>;
  readonly sendsText?: boolean;
  readonly textLimits: readonly TextLimit[];
}

const mebibyte = 1024 * 1024;
const second = 1000;
const minute = 60 * second;

/**
 * Maximum binary video payload buffered by server-side social adapters (X, LinkedIn, YouTube,
 * Bluesky, and TikTok FILE_UPLOAD). Kept aligned with `MAX_SOCIAL_MEDIA_BYTES` in `@peal/server`
 * so oversized videos are rejected pre-flight before scheduling.
 */
export const MAX_BINARY_UPLOAD_VIDEO_BYTES = 100 * mebibyte;

/**
 * Maximum video payload accepted by Peal media storage and URL-pull adapters (Threads, Facebook).
 */
export const MAX_URL_PULL_VIDEO_BYTES = 1024 * mebibyte;

const blueskyImage: FormatLimits = { maxByteSize: 2_000_000 };
const linkedinImage: FormatLimits = { maxPixels: 36_152_320 };
const xImage: FormatLimits = { maxByteSize: 5 * mebibyte };

const xVideo: FormatLimits = {
  maxByteSize: MAX_BINARY_UPLOAD_VIDEO_BYTES,
  maxDurationMs: 140 * second,
  minDurationMs: 500,
};

const threadsImage: FormatLimits = {
  aspectRatio: { maximum: 10, minimum: 0.1 },
  maxByteSize: 8 * mebibyte,
};

const threadsVideo: FormatLimits = {
  aspectRatio: { maximum: 10, minimum: 0.01 },
  maxByteSize: MAX_URL_PULL_VIDEO_BYTES,
  maxDurationMs: 5 * minute,
};

const facebookImage: FormatLimits = { maxByteSize: 10 * mebibyte };
const facebookVideo: FormatLimits = { maxByteSize: MAX_URL_PULL_VIDEO_BYTES };

const youtubeVideo: FormatLimits = {
  maxByteSize: MAX_BINARY_UPLOAD_VIDEO_BYTES,
  maxDurationMs: 12 * 60 * minute,
};

const instagramVideo: FormatLimits = {
  aspectRatio: { maximum: 10, minimum: 0.01 },
  maxByteSize: 300 * mebibyte,
  maxDurationMs: 15 * minute,
  minDurationMs: 3 * second,
};

const tiktokImage: FormatLimits = {
  maxByteSize: 20 * mebibyte,
  maxPixels: 1920 * 1080,
};

const tiktokVideo: FormatLimits = {
  maxByteSize: MAX_BINARY_UPLOAD_VIDEO_BYTES,
  maxDurationMs: 10 * minute,
  sideRange: { maximum: 4096, minimum: 360 },
};

const verticalVideo: FormatLimits = {
  aspectRatio: { maximum: 0.6, minimum: 0.5 },
  maxByteSize: MAX_URL_PULL_VIDEO_BYTES,
  minDurationMs: 3 * second,
  sideRange: { maximum: 8192, minimum: 540 },
};

const firstComment = (
  textLimits: readonly TextLimit[],
  needs?: "pageAdministrator",
): FollowUpRules => ({
  comment: needs === undefined ? { textLimits } : { needs, textLimits },
  kind: "comment",
  maximum: 1,
});

const facebookFirstComment = firstComment([{ maximum: 63_206, unit: "codePoints" }]);

const instagramStoryVideo: FormatLimits = {
  aspectRatio: { maximum: 10, minimum: 0.1 },
  maxByteSize: 100 * mebibyte,
  maxDurationMs: 60 * second,
  minDurationMs: 3 * second,
};

const instagramStory: PostFormatRules = {
  maxMedia: 1,
  media: {
    formats: {
      "image/jpeg": {
        aspectRatio: { maximum: 10, minimum: 0.1 },
        maxByteSize: 8 * mebibyte,
      },
      "video/mp4": instagramStoryVideo,
      "video/quicktime": instagramStoryVideo,
    },
    maxVideos: 1,
    mixesKinds: false,
    showsAltText: false,
  },
  mediaRequired: true,
  sendsText: false,
};

const facebookStory: PostFormatRules = {
  maxMedia: 1,
  media: {
    formats: {
      "image/gif": { maxByteSize: 10 * mebibyte },
      "image/jpeg": { maxByteSize: 10 * mebibyte },
      "image/png": { maxByteSize: 10 * mebibyte },
      "video/mp4": { ...verticalVideo, maxDurationMs: 60 * second },
    },
    maxVideos: 1,
    mixesKinds: false,
    showsAltText: false,
  },
  mediaRequired: true,
  sendsText: false,
};

const facebookReel: PostFormatRules = {
  followUps: facebookFirstComment,
  maxMedia: 1,
  media: {
    formats: { "video/mp4": { ...verticalVideo, maxDurationMs: 90 * second } },
    maxVideos: 1,
    mixesKinds: false,
    showsAltText: false,
  },
  mediaRequired: true,
  sendsText: true,
};

const thread: FollowUpRules = { kind: "thread", maximum: maxFollowUps };
const shortChoices: TextLimit = { maximum: 25, unit: "codePoints" };

/** Official text, media, thread, and first-comment rules for all 8 social platforms. */
export const platformRules: Readonly<Record<SocialPlatform, PlatformRules>> = {
  bluesky: {
    followUps: thread,
    maxMedia: 4,
    media: {
      formats: {
        "image/gif": blueskyImage,
        "image/jpeg": blueskyImage,
        "image/png": blueskyImage,
        "image/webp": blueskyImage,
        "video/mp4": { maxByteSize: MAX_BINARY_UPLOAD_VIDEO_BYTES, maxDurationMs: 3 * minute },
      },
      maxAltTextLength: 2000,
      maxVideos: 1,
      mixesKinds: false,
      showsAltText: true,
    },
    mediaRequired: false,
    textLimits: [
      { maximum: 300, unit: "graphemes" },
      { maximum: 3000, unit: "utf8Bytes" },
    ],
  },
  facebook: {
    followUps: facebookFirstComment,
    media: {
      formats: {
        "image/gif": facebookImage,
        "image/jpeg": facebookImage,
        "image/png": facebookImage,
        "video/mp4": facebookVideo,
        "video/quicktime": facebookVideo,
      },
      maxVideos: 1,
      mixesKinds: false,
      showsAltText: true,
    },
    mediaRequired: false,
    postFormats: { reel: facebookReel, story: facebookStory },
    textLimits: [{ maximum: 63_206, unit: "codePoints" }],
  },
  instagram: {
    followUps: firstComment([{ maximum: 2200, unit: "codePoints" }]),
    maxHashtags: 30,
    maxMedia: 10,
    maxMentions: 20,
    media: {
      formats: {
        "image/jpeg": {
          aspectRatio: { maximum: 1.91, minimum: 0.8 },
          maxByteSize: 8 * mebibyte,
        },
        "video/mp4": instagramVideo,
        "video/quicktime": instagramVideo,
      },
      maxAltTextLength: 1000,
      mixesKinds: true,
      showsAltText: true,
    },
    mediaRequired: true,
    postFormats: { story: instagramStory },
    textLimits: [{ maximum: 2200, unit: "codePoints" }],
  },
  linkedin: {
    followUps: firstComment([{ maximum: 3000, unit: "codePoints" }], "pageAdministrator"),
    maxMedia: 20,
    media: {
      formats: {
        "application/pdf": { maxByteSize: 100 * mebibyte, maxMediaWith: 1 },
        "image/gif": linkedinImage,
        "image/jpeg": linkedinImage,
        "image/png": linkedinImage,
        "video/mp4": {
          maxByteSize: MAX_BINARY_UPLOAD_VIDEO_BYTES,
          maxDurationMs: 30 * minute,
          minByteSize: 75_000,
          minDurationMs: 3 * second,
        },
      },
      maxAltTextLength: 4086,
      maxVideos: 1,
      mixesKinds: false,
      showsAltText: true,
    },
    mediaRequired: false,
    textLimits: [{ maximum: 3000, unit: "codePoints" }],
  },
  threads: {
    followUps: thread,
    maxLinks: 5,
    maxMedia: 20,
    media: {
      formats: {
        "image/jpeg": threadsImage,
        "image/png": threadsImage,
        "video/mp4": threadsVideo,
        "video/quicktime": threadsVideo,
      },
      maxAltTextLength: 1000,
      mixesKinds: true,
      showsAltText: true,
    },
    mediaRequired: false,
    poll: {
      choiceLimit: shortChoices,
      duration: { _tag: "platformDecides" },
      maxChoices: 4,
      minChoices: 2,
      multipleChoice: false,
    },
    textLimits: [{ maximum: 500, unit: "emojiBytes" }],
  },
  tiktok: {
    maxMedia: 35,
    media: {
      formats: {
        "image/jpeg": tiktokImage,
        "image/webp": tiktokImage,
        "video/mp4": tiktokVideo,
        "video/quicktime": tiktokVideo,
      },
      maxVideos: 1,
      mixesKinds: false,
      showsAltText: false,
    },
    mediaRequired: true,
    textLimits: [{ maximum: 2200, unit: "utf16Units" }],
  },
  x: {
    followUps: thread,
    maxMedia: 4,
    media: {
      formats: {
        "image/gif": { maxByteSize: 15 * mebibyte, maxMediaWith: 1 },
        "image/jpeg": xImage,
        "image/png": xImage,
        "image/webp": xImage,
        "video/mp4": xVideo,
        "video/quicktime": xVideo,
      },
      maxAltTextLength: 1000,
      maxVideos: 1,
      mixesKinds: false,
      showsAltText: true,
    },
    mediaRequired: false,
    poll: {
      choiceLimit: shortChoices,
      duration: { _tag: "range", maximumMinutes: 10_080, minimumMinutes: 5 },
      maxChoices: 4,
      minChoices: 2,
      multipleChoice: false,
    },
    textLimits: [{ maximum: 280, unit: "weighted" }],
  },
  youtube: {
    followUps: firstComment([{ maximum: 5000, unit: "utf8Bytes" }]),
    forbiddenCharacters: ["<", ">"],
    maxMedia: 1,
    media: {
      formats: { "video/mp4": youtubeVideo, "video/quicktime": youtubeVideo },
      maxVideos: 1,
      mixesKinds: false,
      showsAltText: false,
    },
    mediaRequired: true,
    textLimits: [{ maximum: 5000, unit: "utf8Bytes" }],
  },
};

export const postFormatOf = (
  platform: SocialPlatform,
  options: TargetOptions | undefined,
): string | undefined =>
  options?.platform === platform &&
  (options.platform === "instagram" || options.platform === "facebook") &&
  options.format !== undefined &&
  options.format !== "feed"
    ? options.format
    : undefined;

const mergedFormatRulesCache = new Map<string, PlatformRules>();

export const rulesFor = (
  platform: SocialPlatform,
  options: TargetOptions | undefined,
): PlatformRules => {
  const rules = platformRules[platform];
  const name = postFormatOf(platform, options);

  if (name === undefined) {
    return rules;
  }

  const cacheKey = `${platform}:${name}`;
  const cached = mergedFormatRulesCache.get(cacheKey);

  if (cached !== undefined) {
    return cached;
  }

  const format = rules.postFormats?.[name];

  if (format === undefined) {
    return rules;
  }

  const {
    followUps: _followUps,
    maxMedia: _maxMedia,
    media: _media,
    postFormats: _postFormats,
    ...base
  } = rules;

  const merged: PlatformRules = { ...base, ...format };
  mergedFormatRulesCache.set(cacheKey, merged);

  return merged;
};

export const partRulesFor = (platform: SocialPlatform, options?: TargetOptions): PlatformRules => {
  const rules = rulesFor(platform, options);
  const comment = rules.followUps?.comment;

  return comment === undefined
    ? rules
    : { maxMedia: 0, mediaRequired: false, textLimits: comment.textLimits };
};

export interface MediaAttachmentMeta {
  readonly altText?: string;
  readonly byteSize: number;
  readonly contentType: MediaType;
  readonly durationMs?: number;
  readonly height?: number;
  readonly width?: number;
}

export interface PartValidationIssue {
  readonly code:
    | "alt_text_too_long"
    | "aspect_ratio_out_of_range"
    | "dimensions_out_of_range"
    | "duration_out_of_range"
    | "forbidden_character"
    | "media_byte_size_out_of_range"
    | "media_required"
    | "mixed_media_kinds"
    | "text_too_long"
    | "too_many_hashtags"
    | "too_many_links"
    | "too_many_media"
    | "too_many_mentions"
    | "too_many_videos"
    | "unsupported_media_type";
  readonly message: string;
}

const validateMediaFormat = (
  attachment: MediaAttachmentMeta,
  limit: FormatLimits,
  totalCount: number,
  issues: PartValidationIssue[],
): void => {
  if (limit.maxByteSize !== undefined && attachment.byteSize > limit.maxByteSize) {
    issues.push({
      code: "media_byte_size_out_of_range",
      message: `File exceeds ${String(limit.maxByteSize)} bytes.`,
    });
  }

  if (limit.minByteSize !== undefined && attachment.byteSize < limit.minByteSize) {
    issues.push({
      code: "media_byte_size_out_of_range",
      message: `File is smaller than ${String(limit.minByteSize)} bytes.`,
    });
  }

  if (limit.maxMediaWith !== undefined && totalCount > limit.maxMediaWith) {
    issues.push({
      code: "too_many_media",
      message: `${attachment.contentType} allows at most ${String(limit.maxMediaWith)} file(s) per post.`,
    });
  }

  if (
    attachment.durationMs !== undefined &&
    ((limit.maxDurationMs !== undefined && attachment.durationMs > limit.maxDurationMs) ||
      (limit.minDurationMs !== undefined && attachment.durationMs < limit.minDurationMs))
  ) {
    issues.push({
      code: "duration_out_of_range",
      message: "Media duration is outside platform limits.",
    });
  }

  if (
    limit.aspectRatio !== undefined &&
    attachment.width !== undefined &&
    attachment.height !== undefined &&
    attachment.height > 0
  ) {
    const ratio = attachment.width / attachment.height;

    if (ratio < limit.aspectRatio.minimum || ratio > limit.aspectRatio.maximum) {
      issues.push({
        code: "aspect_ratio_out_of_range",
        message: "Media aspect ratio is outside platform limits.",
      });
    }
  }

  if (
    limit.maxPixels !== undefined &&
    attachment.width !== undefined &&
    attachment.height !== undefined &&
    attachment.width * attachment.height > limit.maxPixels
  ) {
    issues.push({
      code: "dimensions_out_of_range",
      message: `Media pixel count exceeds ${String(limit.maxPixels)} pixels.`,
    });
  }

  if (
    limit.sideRange !== undefined &&
    ((attachment.width !== undefined &&
      (attachment.width < limit.sideRange.minimum || attachment.width > limit.sideRange.maximum)) ||
      (attachment.height !== undefined &&
        (attachment.height < limit.sideRange.minimum ||
          attachment.height > limit.sideRange.maximum)))
  ) {
    issues.push({
      code: "dimensions_out_of_range",
      message: `Media dimensions must be between ${String(limit.sideRange.minimum)} and ${String(limit.sideRange.maximum)} pixels per side.`,
    });
  }
};

/** Pure pre-flight validator checking text and media limits for a post part on one platform. */
export const validatePostPart = (
  platform: SocialPlatform,
  text: string,
  media: readonly MediaAttachmentMeta[],
  options?: TargetOptions,
  isFollowUp = false,
): readonly PartValidationIssue[] => {
  const rules = isFollowUp ? partRulesFor(platform, options) : rulesFor(platform, options);
  const issues: PartValidationIssue[] = [];

  if (rules.sendsText !== false) {
    for (const limit of rules.textLimits) {
      const length = measureText(text, limit.unit);

      if (length > limit.maximum) {
        issues.push({
          code: "text_too_long",
          message: `Text length ${String(length)} exceeds ${String(limit.maximum)} (${limit.unit}).`,
        });
      }
    }

    for (const forbidden of rules.forbiddenCharacters ?? []) {
      if (text.includes(forbidden)) {
        issues.push({
          code: "forbidden_character",
          message: `Text contains forbidden character "${forbidden}".`,
        });
      }
    }

    if (rules.maxHashtags !== undefined && countHashtags(text) > rules.maxHashtags) {
      issues.push({
        code: "too_many_hashtags",
        message: `At most ${String(rules.maxHashtags)} hashtags are allowed.`,
      });
    }

    if (rules.maxMentions !== undefined && countMentions(text) > rules.maxMentions) {
      issues.push({
        code: "too_many_mentions",
        message: `At most ${String(rules.maxMentions)} mentions are allowed.`,
      });
    }

    if (rules.maxLinks !== undefined && countLinks(text) > rules.maxLinks) {
      issues.push({
        code: "too_many_links",
        message: `At most ${String(rules.maxLinks)} links are allowed.`,
      });
    }
  }

  if (rules.mediaRequired && Array.isReadonlyArrayEmpty(media)) {
    issues.push({
      code: "media_required",
      message: `${platform} requires at least one media attachment.`,
    });
  }

  if (rules.maxMedia !== undefined && media.length > rules.maxMedia) {
    issues.push({
      code: "too_many_media",
      message: `At most ${String(rules.maxMedia)} media attachments are allowed.`,
    });
  }

  if (rules.media !== undefined && Array.isReadonlyArrayNonEmpty(media)) {
    let firstKind: ReturnType<typeof mediaKindOf> | undefined;
    let hasMixedKinds = false;
    let videoCount = 0;

    for (const item of media) {
      const kind = mediaKindOf(item.contentType);

      if (firstKind === undefined) {
        firstKind = kind;
      } else if (kind !== firstKind) {
        hasMixedKinds = true;
      }

      if (kind === "video") {
        videoCount += 1;
      }
    }

    if (!rules.media.mixesKinds && hasMixedKinds) {
      issues.push({
        code: "mixed_media_kinds",
        message: `${platform} does not allow mixing media kinds in one part.`,
      });
    }

    if (rules.media.maxVideos !== undefined && videoCount > rules.media.maxVideos) {
      issues.push({
        code: "too_many_videos",
        message: `At most ${String(rules.media.maxVideos)} video(s) are allowed.`,
      });
    }

    for (const item of media) {
      const format = rules.media.formats[item.contentType];

      if (format === undefined) {
        issues.push({
          code: "unsupported_media_type",
          message: `${item.contentType} is not supported on ${platform}.`,
        });
      } else {
        validateMediaFormat(item, format, media.length, issues);
      }

      if (
        item.altText !== undefined &&
        rules.media.maxAltTextLength !== undefined &&
        measureText(item.altText, "codePoints") > rules.media.maxAltTextLength
      ) {
        issues.push({
          code: "alt_text_too_long",
          message: `Alt text exceeds ${String(rules.media.maxAltTextLength)} characters.`,
        });
      }
    }
  }

  return issues;
};

export interface PostPartForValidation {
  readonly media: readonly MediaAttachmentMeta[];
  readonly text: string;
}

export type PostValidationIssueCode =
  | PartValidationIssue["code"]
  | "empty_post"
  | "first_comment_conflicts_with_extra_parts"
  | "follow_up_media_not_supported"
  | "follow_up_not_supported"
  | "too_many_follow_ups";

export interface PostTargetValidationIssue {
  readonly code: PostValidationIssueCode;
  readonly message: string;
  readonly partIndex: number;
}

export interface PostFollowUpValidationResult {
  readonly issues: readonly PostTargetValidationIssue[];
  readonly partsToValidateCount: number;
}

const firstCommentIssuesOf = (input: {
  readonly options: TargetOptions | undefined;
  readonly platform: SocialPlatform;
  readonly trimmedFirstComment: string;
}): readonly PostTargetValidationIssue[] =>
  input.trimmedFirstComment.length === 0
    ? []
    : validatePostPart(input.platform, input.trimmedFirstComment, [], input.options, true).map(
        (issue) => ({ ...issue, partIndex: 0 }),
      );

const validateUnsupportedFollowUps = (input: {
  readonly extraParts: readonly PostPartForValidation[];
  readonly platformLabel: string;
  readonly trimmedFirstComment: string;
}): PostFollowUpValidationResult => ({
  issues: [
    ...(input.trimmedFirstComment.length > 0
      ? [
          {
            code: "follow_up_not_supported" as const,
            message: `${input.platformLabel} does not support first comments.`,
            partIndex: 0,
          },
        ]
      : []),
    ...(Array.isReadonlyArrayNonEmpty(input.extraParts)
      ? [
          {
            code: "follow_up_not_supported" as const,
            message: `${input.platformLabel} does not support follow-up parts.`,
            partIndex: 1,
          },
        ]
      : []),
  ],
  partsToValidateCount: 1,
});

const validateCommentFollowUps = (input: {
  readonly extraParts: readonly PostPartForValidation[];
  readonly followUps: FollowUpRules;
  readonly options: TargetOptions | undefined;
  readonly partCount: number;
  readonly platform: SocialPlatform;
  readonly platformLabel: string;
  readonly trimmedFirstComment: string;
}): PostFollowUpValidationResult => {
  const issues: PostTargetValidationIssue[] = [];
  const hasExplicitFirstComment = input.trimmedFirstComment.length > 0;

  if (hasExplicitFirstComment && Array.isReadonlyArrayNonEmpty(input.extraParts)) {
    issues.push({
      code: "first_comment_conflicts_with_extra_parts",
      message: `${input.platformLabel} supports only one first comment; remove extra parts or clear firstComment.`,
      partIndex: 1,
    });
  } else if (input.extraParts.length > input.followUps.maximum) {
    issues.push({
      code: "too_many_follow_ups",
      message: `${input.platformLabel} supports at most ${String(input.followUps.maximum)} follow-up comment; remove extra parts from part #${String(input.followUps.maximum + 2)} onward.`,
      partIndex: input.followUps.maximum + 1,
    });
  }

  return {
    issues: [...issues, ...firstCommentIssuesOf(input)],
    partsToValidateCount: Math.min(input.partCount, input.followUps.maximum + 1),
  };
};

const validateThreadFollowUps = (input: {
  readonly extraParts: readonly PostPartForValidation[];
  readonly followUps: FollowUpRules;
  readonly options: TargetOptions | undefined;
  readonly partCount: number;
  readonly platform: SocialPlatform;
  readonly platformLabel: string;
  readonly trimmedFirstComment: string;
}): PostFollowUpValidationResult => {
  const issues: PostTargetValidationIssue[] = [
    ...(input.extraParts.length > input.followUps.maximum
      ? [
          {
            code: "too_many_follow_ups" as const,
            message: `${input.platformLabel} supports at most ${String(input.followUps.maximum)} follow-up parts.`,
            partIndex: input.followUps.maximum + 1,
          },
        ]
      : []),
    ...firstCommentIssuesOf(input),
    ...input.extraParts.flatMap((part, offset) =>
      Array.isReadonlyArrayNonEmpty(part.media)
        ? [
            {
              code: "follow_up_media_not_supported" as const,
              message:
                "Media attachments on follow-up parts are not supported; attach media to the primary post part instead.",
              partIndex: offset + 1,
            },
          ]
        : [],
    ),
  ];

  return { issues, partsToValidateCount: input.partCount };
};

/**
 * Evaluates follow-up structure rules (unsupported follow-ups, excess follow-ups, firstComment
 * conflict, and unsupported follow-up media) without re-scanning every part's text.
 */
export const validatePostFollowUpRules = (input: {
  readonly firstComment?: string | undefined;
  readonly options?: TargetOptions | undefined;
  readonly parts: readonly PostPartForValidation[];
  readonly platform: SocialPlatform;
}): PostFollowUpValidationResult => {
  const { firstComment, options, parts, platform } = input;
  const [primaryPart, ...extraParts] = parts;
  if (primaryPart === undefined) {
    return {
      issues: [
        {
          code: "empty_post",
          message: "A post needs at least one part.",
          partIndex: 0,
        },
      ],
      partsToValidateCount: 0,
    };
  }

  const followUps = rulesFor(platform, options).followUps;
  const trimmedFirstComment = firstComment?.trim() ?? "";
  const formatName = postFormatOf(platform, options);
  const platformLabel = formatName === undefined ? platform : `${platform} (${formatName})`;

  if (followUps === undefined) {
    return validateUnsupportedFollowUps({ extraParts, platformLabel, trimmedFirstComment });
  }

  const shared = {
    extraParts,
    followUps,
    options,
    partCount: parts.length,
    platform,
    platformLabel,
    trimmedFirstComment,
  };

  return followUps.kind === "comment"
    ? validateCommentFollowUps(shared)
    : validateThreadFollowUps(shared);
};

/**
 * Pure pre-flight validator checking all parts, follow-up limits, and optional first comment
 * against one platform's rules. Shared by `/v1/posts/validate` and `SchedulePost`.
 */
export const validatePostForTarget = (input: {
  readonly firstComment?: string | undefined;
  readonly options?: TargetOptions | undefined;
  readonly parts: readonly PostPartForValidation[];
  readonly platform: SocialPlatform;
}): readonly PostTargetValidationIssue[] => {
  const { options, parts, platform } = input;
  const followUpCheck = validatePostFollowUpRules(input);
  const issues: PostTargetValidationIssue[] = [];

  for (let partIndex = 0; partIndex < followUpCheck.partsToValidateCount; partIndex += 1) {
    const part = parts[partIndex];
    if (part === undefined) {
      continue;
    }
    for (const issue of validatePostPart(platform, part.text, part.media, options, partIndex > 0)) {
      issues.push({ ...issue, partIndex });
    }
  }

  for (const issue of followUpCheck.issues) {
    issues.push(issue);
  }

  return issues;
};

/** Maximum UTF-16 length for TikTok video captions (`title`) and Photo Mode `description`. */
export const maxTikTokVideoTitleLength = 2200;
export const maxTikTokPhotoDescriptionLength = 4000;

/** Portable ATProto rich-text facet using exact UTF-8 byte offsets. */
export type BlueskyFacetFeature =
  | { readonly $type: "app.bsky.richtext.facet#link"; readonly uri: string }
  | { readonly $type: "app.bsky.richtext.facet#tag"; readonly tag: string }
  | { readonly $type: "app.bsky.richtext.facet#mention"; readonly did: string };

export interface BlueskyFacet {
  readonly features: readonly BlueskyFacetFeature[];
  readonly index: { readonly byteEnd: number; readonly byteStart: number };
}

const BSKY_URL_RE = /https?:\/\/[^\s<>()[\]{}"']+/gu;
const BSKY_TAG_RE = /(?<![\p{L}\p{N}_&#])#([\p{L}\p{N}_]*\p{L}[\p{L}\p{N}_]*)/gu;
const BSKY_MENTION_RE =
  /(?<![\p{L}\p{N}_@.-])@([A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+)/gu;

const isTrailingUrlPunctCode = (code: number): boolean =>
  code === 46 || // '.'
  code === 44 || // ','
  code === 33 || // '!'
  code === 63 || // '?'
  code === 59 || // ';'
  code === 58; // ':'

const trimTrailingUrlPunct = (raw: string): string => {
  let end = raw.length;
  while (end > 0 && isTrailingUrlPunctCode(raw.charCodeAt(end - 1))) {
    end -= 1;
  }
  return end === raw.length ? raw : raw.slice(0, end);
};

/** The handles a text mentions, in lower case and once each. */
export const blueskyHandlesIn = (text: string): readonly string[] => [
  ...new Set([...text.matchAll(BSKY_MENTION_RE)].flatMap((match) => match[1]?.toLowerCase() ?? [])),
];

const appendFacetMatches = (
  text: string,
  pattern: RegExp,
  facets: BlueskyFacet[],
  links: readonly BlueskyFacet[],
  buildFacet: (
    match: RegExpExecArray,
    byteStart: number,
  ) => { readonly byteEnd: number; readonly feature: BlueskyFacet["features"][number] } | undefined,
): void => {
  let lastCharIdx = 0;
  let lastByteOffset = 0;
  // Links and matches both come in text order, so one pass over the links finds overlaps.
  let linkIdx = 0;

  for (const match of text.matchAll(pattern)) {
    const index = match.index;
    if (index > lastCharIdx) {
      lastByteOffset += utf8BytesOf(text.slice(lastCharIdx, index));
      lastCharIdx = index;
    }

    const built = buildFacet(match, lastByteOffset);
    if (built === undefined) {
      continue;
    }

    let link = links[linkIdx];
    while (link !== undefined && link.index.byteEnd <= lastByteOffset) {
      linkIdx += 1;
      link = links[linkIdx];
    }

    if (link !== undefined && link.index.byteStart < built.byteEnd) {
      continue;
    }

    facets.push({
      features: [built.feature],
      index: { byteEnd: built.byteEnd, byteStart: lastByteOffset },
    });
  }
};

/**
 * Extracts ATProto rich-text facets (`link`, `tag`, and optionally resolved `@mention` DIDs)
 * using exact portable UTF-8 byte offsets (no Node `Buffer` dependency).
 */
export const extractBlueskyFacets = (
  text: string,
  resolvedMentions?: Readonly<Record<string, string>>,
): readonly BlueskyFacet[] => {
  const hasHttp = text.includes("http");
  const hasHash = text.includes("#");
  const hasAt = resolvedMentions !== undefined && text.includes("@");
  if (!hasHttp && !hasHash && !hasAt) {
    return [];
  }

  const facets: BlueskyFacet[] = [];

  if (hasHttp) {
    appendFacetMatches(text, BSKY_URL_RE, facets, [], (match, byteStart) => {
      const uri = trimTrailingUrlPunct(match[0]);

      return uri.length === 0
        ? undefined
        : {
            byteEnd: byteStart + utf8BytesOf(uri),
            feature: { $type: "app.bsky.richtext.facet#link", uri },
          };
    });
  }

  const links = [...facets];

  if (hasHash) {
    appendFacetMatches(text, BSKY_TAG_RE, facets, links, (match, byteStart) => {
      const tag = match[1];

      return tag === undefined || tag.length === 0 || tag.length > 64
        ? undefined
        : {
            byteEnd: byteStart + utf8BytesOf(match[0]),
            feature: { $type: "app.bsky.richtext.facet#tag", tag },
          };
    });
  }

  if (hasAt && resolvedMentions !== undefined) {
    appendFacetMatches(text, BSKY_MENTION_RE, facets, links, (match, byteStart) => {
      const handle = match[1]?.toLowerCase();
      const did = handle === undefined ? undefined : resolvedMentions[handle];

      return did === undefined || did.length === 0
        ? undefined
        : {
            byteEnd: byteStart + utf8BytesOf(match[0]),
            feature: { $type: "app.bsky.richtext.facet#mention", did },
          };
    });
  }

  return facets.length > 1
    ? facets.toSorted((first, second) => first.index.byteStart - second.index.byteStart)
    : facets;
};

const isCalendarDay = Schema.is(CalendarDay);

/** A recording date as the time YouTube stores. A plain date is midnight UTC. */
export const youTubeRecordingTime = (recordingDate: string): string | undefined =>
  isCalendarDay(recordingDate.slice(0, 10))
    ? Option.getOrUndefined(Option.map(DateTime.make(recordingDate), DateTime.formatIso))
    : undefined;

export interface TargetOptionIssue {
  readonly code: string;
  readonly message: string;
}

const validateXOptions = ({
  communityId,
  shareWithFollowers,
}: XOptions): readonly TargetOptionIssue[] => [
  ...(shareWithFollowers === true && communityId === undefined
    ? [
        {
          code: "x_share_with_followers_needs_community",
          message: "X shareWithFollowers=true needs a communityId.",
        },
      ]
    : []),
  ...(communityId !== undefined && !/^\d{1,19}$/u.test(communityId)
    ? [
        {
          code: "x_community_id_invalid",
          message: "X communityId is the number at the end of the community's address.",
        },
      ]
    : []),
];

/** Only a Reel has these. A story also takes no collaborators. */
const reelOnlyOptions = ["audioName", "coverMediaId", "thumbOffsetMs", "trialReel"] as const;

const validateInstagramOptions = (
  options: InstagramOptions,
  mediaTypes: readonly string[] | undefined,
): readonly TargetOptionIssue[] => {
  const isStory = options.format === "story";
  const isReel =
    !isStory &&
    (mediaTypes === undefined ||
      (mediaTypes.length === 1 && mediaTypes[0]?.startsWith("video/") === true));
  const reelOnly = isReel ? [] : reelOnlyOptions.filter((name) => options[name] !== undefined);

  return [
    ...reelOnly.map((name) => ({
      code: "instagram_option_needs_reel",
      message: `Instagram ${name} works on a Reel only: a feed post with one video.`,
    })),
    ...(isStory && (options.collaborators ?? []).length > 0
      ? [
          {
            code: "instagram_story_has_no_collaborators",
            message: "Instagram stories can't have collaborators.",
          },
        ]
      : []),
    ...(options.audioName !== undefined && options.audioName.length > maxInstagramAudioNameLength
      ? [
          {
            code: "instagram_audio_name_too_long",
            message: `Instagram audioName exceeds ${String(maxInstagramAudioNameLength)} characters.`,
          },
        ]
      : []),
  ];
};

/** A topic as Threads takes it: without the `#` people often write in front. */
export const threadsTopicTag = (topicTag: string): string => topicTag.trim().replace(/^#/u, "");

const isWebAddress = (text: string, maxLength: number): boolean =>
  text.length <= maxLength && /^https?:\/\//iu.test(text) && URL.canParse(text);

/** What Threads refuses next to `isGhostPost`: such a post is plain text on its own. */
const notOnGhostPosts = ["isSpoilerMedia", "linkAttachment", "replyControl", "topicTag"] as const;

const isThreadsTopic = (topicTag: string): boolean => {
  const topic = threadsTopicTag(topicTag);

  return topic.length > 0 && topic.length <= maxThreadsTopicTagLength && !/[.&]/u.test(topic);
};

const ghostPostIssues = (
  options: ThreadsOptions,
  { mediaTypes = [], partCount = 1 }: PostShape,
): readonly TargetOptionIssue[] => {
  const combined = notOnGhostPosts.filter(
    (name) => ![undefined, false, "everyone"].includes(options[name]),
  );
  const others = Array.isReadonlyArrayNonEmpty(combined)
    ? ` It can't have ${combined.join(", ")}.`
    : "";

  return Array.isReadonlyArrayNonEmpty(mediaTypes) ||
    partCount > 1 ||
    Array.isReadonlyArrayNonEmpty(combined)
    ? [
        {
          code: "threads_ghost_post_is_text_only",
          message: `A Threads ghost post is one text post, without media or more parts.${others}`,
        },
      ]
    : [];
};

const threadsLinkIssues = (
  link: string,
  { mediaTypes = [] }: PostShape,
): readonly TargetOptionIssue[] => {
  if (!isWebAddress(link, maxThreadsLinkLength)) {
    return [
      {
        code: "threads_link_attachment_invalid",
        message: `Threads linkAttachment must be a web address of at most ${String(maxThreadsLinkLength)} characters.`,
      },
    ];
  }

  return Array.isReadonlyArrayNonEmpty(mediaTypes)
    ? [
        {
          code: "threads_link_attachment_needs_text_only",
          message: "Threads shows a linkAttachment only on a post without media.",
        },
      ]
    : [];
};

const validateThreadsOptions = (
  options: ThreadsOptions,
  post: PostShape,
): readonly TargetOptionIssue[] => {
  const { isGhostPost, isSpoilerMedia, linkAttachment, topicTag } = options;

  return [
    ...(isGhostPost === true ? ghostPostIssues(options, post) : []),
    ...(isSpoilerMedia === true && post.mediaTypes?.length === 0
      ? [
          {
            code: "threads_spoiler_needs_media",
            message: "Threads isSpoilerMedia=true needs an image or a video to hide.",
          },
        ]
      : []),
    ...(linkAttachment !== undefined ? threadsLinkIssues(linkAttachment, post) : []),
    ...(topicTag !== undefined && !isThreadsTopic(topicTag)
      ? [
          {
            code: "threads_topic_tag_invalid",
            message: `A Threads topicTag has 1 to ${String(maxThreadsTopicTagLength)} characters, without periods or ampersands.`,
          },
        ]
      : []),
  ];
};

const replyGroups = ["replyFollowers", "replyFollowing", "replyMentioned"] as const;

const validateBlueskyOptions = (
  options: BlueskyOptions,
  { text }: PostShape,
): readonly TargetOptionIssue[] => {
  const groups = replyGroups.filter((name) => options[name] === true);

  if (options.replies === "limited") {
    if (
      options.replyMentioned === true &&
      text !== undefined &&
      blueskyHandlesIn(text).length === 0
    ) {
      return [
        {
          code: "bluesky_reply_mentioned_needs_a_handle",
          message:
            "Bluesky replyMentioned lets the people in the first post reply, so mention one by handle, such as @name.example.com.",
        },
      ];
    }

    return Array.isReadonlyArrayEmpty(groups)
      ? [
          {
            code: "bluesky_limited_replies_need_a_group",
            message: `Bluesky replies="limited" needs at least one of ${replyGroups.join(", ")}.`,
          },
        ]
      : [];
  }

  return Array.isReadonlyArrayNonEmpty(groups)
    ? [
        {
          code: "bluesky_reply_group_needs_limited_replies",
          message: `Bluesky ${groups.join(", ")} works with replies="limited" only.`,
        },
      ]
    : [];
};

const linkedInOrganization = /^urn:li:organization(?:Brand)?:\d+$/u;

/**
 * Cuts a text at each `@name` of a mentioned page. The longest name wins, so `@Northstar Cafe` is
 * never read as `@Northstar`.
 */
export const splitLinkedInMentions = (
  text: string,
  mentioned: readonly LinkedInMention[],
): ReadonlyArray<LinkedInMention | string> => {
  const byName = new Map(mentioned.map((mention) => [mention.name, mention]));
  const names = [...byName.keys()]
    .filter((name) => name.length > 0)
    .toSorted((first, second) => second.length - first.length)
    .map((name) => name.replaceAll(/[$()*+.?[\\\]^{|}]/gu, String.raw`\$&`));
  if (Array.isReadonlyArrayEmpty(names)) {
    return [text];
  }

  return text
    .split(new RegExp(String.raw`(?<![\p{L}\p{N}_])@(${names.join("|")})(?![\p{L}\p{N}_])`, "u"))
    .map((piece, index) => (index % 2 === 1 ? (byName.get(piece) ?? piece) : piece));
};

const linkedInMentionIssues = (
  mentioned: readonly LinkedInMention[],
  text: string | undefined,
): readonly TargetOptionIssue[] => {
  const written = new Set(text === undefined ? mentioned : splitLinkedInMentions(text, mentioned));

  return mentioned.flatMap((mention) => {
    if (!linkedInOrganization.test(mention.urn)) {
      return [
        {
          code: "linkedin_mention_urn_invalid",
          message: `LinkedIn mentions "${mention.name}" with an invalid urn. Use urn:li:organization:<number>.`,
        },
      ];
    }

    return written.has(mention)
      ? []
      : [
          {
            code: "linkedin_mention_not_in_text",
            message: `LinkedIn mentions "${mention.name}", but the post's text has no "@${mention.name}".`,
          },
        ];
  });
};

const linkedInCardIssues = (
  { linkDescription = "", linkTitle = "", linkUrl }: LinkedInOptions,
  { mediaTypes = [] }: PostShape,
): readonly TargetOptionIssue[] => {
  if (linkUrl === undefined) {
    return linkTitle.length > 0 || linkDescription.length > 0
      ? [
          {
            code: "linkedin_link_url_required",
            message: "LinkedIn linkTitle and linkDescription need a linkUrl.",
          },
        ]
      : [];
  }
  if (!isWebAddress(linkUrl, maxLinkedInLinkUrlLength)) {
    return [
      {
        code: "linkedin_link_url_invalid",
        message: `LinkedIn linkUrl must be a web address of at most ${String(maxLinkedInLinkUrlLength)} characters.`,
      },
    ];
  }
  if (Array.isReadonlyArrayNonEmpty(mediaTypes)) {
    return [
      {
        code: "linkedin_link_card_has_no_media",
        message: "LinkedIn shows either a link card or the post's files, so remove one of them.",
      },
    ];
  }

  return linkTitle.length > maxLinkedInLinkTitleLength ||
    linkDescription.length > maxLinkedInLinkDescriptionLength
    ? [
        {
          code: "linkedin_link_card_too_long",
          message: `A LinkedIn link card has at most ${String(maxLinkedInLinkTitleLength)} characters of title and ${String(maxLinkedInLinkDescriptionLength)} of description.`,
        },
      ]
    : [];
};

/** TikTok has these for photos only. */
const tikTokPhotoOptions = ["autoAddMusic", "photoCoverIndex", "photoTitle"] as const;

const tikTokPhotoIssues = (
  options: TikTokOptions,
  { mediaTypes }: PostShape,
): readonly TargetOptionIssue[] => {
  if (options.autoAddMusic === true && options.deliveryMode === "draftInbox") {
    return [
      {
        code: "tiktok_music_needs_direct_post",
        message:
          "TikTok adds music to a photo post only when it is published directly. In the inbox, the creator picks it.",
      },
    ];
  }
  if (mediaTypes === undefined || Array.isReadonlyArrayEmpty(mediaTypes)) {
    return [];
  }
  if (mediaTypes.some((type) => type.startsWith("video/"))) {
    return pipe(
      tikTokPhotoOptions,
      Array.filter((name) => options[name] !== undefined && options[name] !== false),
      Array.map((name) => ({
        code: "tiktok_option_needs_photos",
        message: `TikTok ${name} works on a photo post only.`,
      })),
    );
  }

  return [
    ...((options.photoCoverIndex ?? 0) >= mediaTypes.length
      ? [
          {
            code: "tiktok_photo_cover_out_of_range",
            message: `TikTok photoCoverIndex counts from 0, so it must be below ${String(mediaTypes.length)} for this post.`,
          },
        ]
      : []),
    ...(options.videoCoverTimestampMs !== undefined
      ? [
          {
            code: "tiktok_option_needs_video",
            message: "TikTok videoCoverTimestampMs works on a video only.",
          },
        ]
      : []),
  ];
};

/** What is known of the post an option goes with. A caller leaves out what it doesn't know. */
export interface PostShape {
  readonly mediaTypes?: readonly string[] | undefined;
  readonly partCount?: number | undefined;
  readonly text?: string | undefined;
}

/** Settings of one account that its network can't take together, or not with this post. */
export const validateTargetOptions = (
  options: TargetOptions | undefined,
  post: PostShape = {},
): readonly TargetOptionIssue[] => {
  if (options?.platform === "bluesky") {
    return validateBlueskyOptions(options, post);
  }
  if (options?.platform === "instagram") {
    return validateInstagramOptions(options, post.mediaTypes);
  }
  if (options?.platform === "linkedin") {
    return [
      ...linkedInMentionIssues(options.mentions ?? [], post.text),
      ...linkedInCardIssues(options, post),
    ];
  }
  if (options?.platform === "threads") {
    return validateThreadsOptions(options, post);
  }

  if (options?.platform === "tiktok") {
    return [...validateTikTokDisclosures(options), ...tikTokPhotoIssues(options, post)];
  }

  if (
    options?.platform === "youtube" &&
    options.recordingDate !== undefined &&
    youTubeRecordingTime(options.recordingDate) === undefined
  ) {
    return [
      {
        code: "youtube_recording_date_invalid",
        message: "YouTube recordingDate must be a date such as 2026-12-01, or an ISO 8601 time.",
      },
    ];
  }

  return options?.platform === "x" ? validateXOptions(options) : [];
};

export interface TikTokDisclosureIssue {
  readonly code:
    | "tiktok_branded_content_cannot_be_private"
    | "tiktok_commercial_disclosure_incomplete"
    | "tiktok_photo_title_too_long"
    | "tiktok_privacy_level_required";
  readonly message: string;
}

/**
 * Pure pre-flight validator for TikTok commercial/UX disclosure rules required by TikTok Audit.
 */
export const validateTikTokDisclosures = (
  options: TikTokOptions,
): readonly TikTokDisclosureIssue[] => {
  const issues: TikTokDisclosureIssue[] = [];

  if (options.deliveryMode !== "draftInbox" && options.privacyLevel === undefined) {
    issues.push({
      code: "tiktok_privacy_level_required",
      message:
        "TikTok Direct Post requires an explicit privacyLevel selection (TikTok UX Guidelines forbid pre-selecting a default audience).",
    });
  }

  if (options.brandContent === true && options.privacyLevel === "SELF_ONLY") {
    issues.push({
      code: "tiktok_branded_content_cannot_be_private",
      message: "TikTok branded content (brandContent=true) cannot be published as SELF_ONLY.",
    });
  }

  if (
    options.commercialContent === true &&
    options.brandOrganic !== true &&
    options.brandContent !== true
  ) {
    issues.push({
      code: "tiktok_commercial_disclosure_incomplete",
      message: "TikTok commercialContent=true requires selecting brandOrganic and/or brandContent.",
    });
  }

  if (
    options.photoTitle !== undefined &&
    measureText(options.photoTitle, "utf16Units") > maxTikTokPhotoTitleLength
  ) {
    issues.push({
      code: "tiktok_photo_title_too_long",
      message: `TikTok photoTitle exceeds ${String(maxTikTokPhotoTitleLength)} UTF-16 code units.`,
    });
  }

  return issues;
};
