import * as Match from "effect/Match";
import * as Schema from "effect/Schema";
import {
  maxExcerptLength,
  rulesOf as blogRulesOf,
  type SitePlatform,
} from "peal-domain-blogs/Article/SiteRules";
import { kindOf, MediaType } from "peal-domain-publishing/Rules/MediaType";
import { optionProblems } from "peal-domain-publishing/Rules/OptionProblems";
import type { PlatformName } from "peal-domain-publishing/Rules/PlatformName";
import {
  countHashtags,
  countLinks,
  countMentions,
  measureText,
  rulesFor,
  textLimitsOf,
} from "peal-domain-publishing/Rules/PostText";
import {
  TikTokPrivacyLevelSchema,
  type TargetOptions,
} from "peal-domain-publishing/Rules/TargetOptions";
import type { Violation } from "peal-domain-publishing/Rules/Violation";
import type { Platform } from "peal-domain-social-accounts/Platform";
import type { ComposerRuleItem } from "#editor/ComposerRulesPopover";
import { t } from "#lib/i18n";
import { platformMeta } from "#lib/platforms";

const SOCIAL_PLATFORMS: ReadonlySet<string> = new Set<PlatformName>([
  "bluesky",
  "discord",
  "facebook",
  "googleBusiness",
  "instagram",
  "linkedin",
  "mastodon",
  "pinterest",
  "slack",
  "snapchat",
  "telegram",
  "threads",
  "tiktok",
  "x",
  "youtube",
]);

const isMediaType = Schema.is(MediaType);

export const asPublishingPlatform = (platform: Platform | null): PlatformName | null =>
  platform !== null && SOCIAL_PLATFORMS.has(platform) ? (platform as PlatformName) : null;

export interface AttachedMediaMeta {
  readonly assetId: string;
  readonly contentType: string;
  readonly byteSize: number;
}

export type PostMediaInput =
  | boolean
  | {
      readonly count: number;
      readonly files?: ReadonlyArray<AttachedMediaMeta> | undefined;
    };

/**
 * Minimal per-platform required options that `peal-domain-publishing` mandates
 * before scheduling or publishing: YouTube (`title`, `madeForKids`),
 * TikTok (`privacyLevel`), and Pinterest (`boardId`).
 */
export const RequiredPlatformOptionsSchema = Schema.Struct({
  youtubeTitle: Schema.String,
  youtubeMadeForKids: Schema.NullOr(Schema.Boolean),
  tiktokPrivacyLevel: Schema.NullOr(TikTokPrivacyLevelSchema),
  pinterestBoardId: Schema.String,
});
export type RequiredPlatformOptions = typeof RequiredPlatformOptionsSchema.Type;

export const EMPTY_REQUIRED_PLATFORM_OPTIONS: RequiredPlatformOptions = {
  youtubeTitle: "",
  youtubeMadeForKids: null,
  tiktokPrivacyLevel: null,
  pinterestBoardId: "",
};

export const sameRequiredPlatformOptions = (
  a: RequiredPlatformOptions,
  b: RequiredPlatformOptions,
): boolean =>
  a.youtubeTitle === b.youtubeTitle &&
  a.youtubeMadeForKids === b.youtubeMadeForKids &&
  a.tiktokPrivacyLevel === b.tiktokPrivacyLevel &&
  a.pinterestBoardId === b.pinterestBoardId;

/**
 * Builds the `TargetOptions` payload for a social target from the composer's
 * required platform options, preserving any untouched optional fields when
 * editing an existing post target.
 */
export const buildTargetOptionsForPlatform = (
  platform: Platform | null,
  req: RequiredPlatformOptions,
  existing?: TargetOptions,
): TargetOptions | undefined => {
  const p = asPublishingPlatform(platform);
  if (p === "youtube") {
    const base = existing?.platform === "youtube" ? existing : { platform: "youtube" as const };
    const title = req.youtubeTitle.trim();
    const out: TargetOptions = {
      ...base,
      ...(title !== "" ? { title } : {}),
      ...(req.youtubeMadeForKids !== null ? { madeForKids: req.youtubeMadeForKids } : {}),
    };
    return Object.keys(out).length > 1 ? out : existing;
  }
  if (p === "tiktok") {
    const base = existing?.platform === "tiktok" ? existing : { platform: "tiktok" as const };
    const out: TargetOptions = {
      ...base,
      ...(req.tiktokPrivacyLevel !== null ? { privacyLevel: req.tiktokPrivacyLevel } : {}),
    };
    return Object.keys(out).length > 1 ? out : existing;
  }
  if (p === "pinterest") {
    const base = existing?.platform === "pinterest" ? existing : { platform: "pinterest" as const };
    const boardId = req.pinterestBoardId.trim();
    const out: TargetOptions = {
      ...base,
      ...(boardId !== "" ? { boardId } : {}),
    };
    return Object.keys(out).length > 1 ? out : existing;
  }
  return existing;
};

/**
 * Hydrates required platform options from an existing post's saved targets so
 * editing a draft in fullscreen preserves YouTube / TikTok / Pinterest fields.
 */
export const extractRequiredPlatformOptions = (
  targets: ReadonlyArray<{ readonly options?: TargetOptions | undefined }>,
): RequiredPlatformOptions => {
  let youtubeTitle = "";
  let youtubeMadeForKids: boolean | null = null;
  let tiktokPrivacyLevel: typeof TikTokPrivacyLevelSchema.Type | null = null;
  let pinterestBoardId = "";

  for (const target of targets) {
    const opts = target.options;
    if (opts === undefined) continue;
    if (opts.platform === "youtube") {
      if (opts.title !== undefined && youtubeTitle === "") {
        youtubeTitle = opts.title;
      }
      if (opts.madeForKids !== undefined && youtubeMadeForKids === null) {
        youtubeMadeForKids = opts.madeForKids;
      }
    } else if (opts.platform === "tiktok") {
      if (opts.privacyLevel !== undefined && tiktokPrivacyLevel === null) {
        tiktokPrivacyLevel = opts.privacyLevel;
      }
    } else if (opts.platform === "pinterest") {
      if (opts.boardId !== undefined && pinterestBoardId === "") {
        pinterestBoardId = opts.boardId;
      }
    }
  }

  return {
    youtubeTitle,
    youtubeMadeForKids,
    tiktokPrivacyLevel,
    pinterestBoardId,
  };
};

const SHORT_MIME_LABELS = {
  "image/jpeg": "JPEG",
  "image/png": "PNG",
  "image/gif": "GIF",
  "image/webp": "WebP",
  "video/mp4": "MP4",
  "video/quicktime": "MOV",
  "application/pdf": "PDF",
  "audio/mpeg": "MP3",
  "audio/mp4": "M4A",
  "audio/wav": "WAV",
} as const satisfies Record<MediaType, string>;

const shortMimeLabel = (mime: string): string =>
  isMediaType(mime) ? SHORT_MIME_LABELS[mime] : mime;

const formatBytesShort = (bytes: number): string => {
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
  }
  if (bytes >= 1024 * 1024) {
    return `${Math.round((bytes / (1024 * 1024)) * 10) / 10} MB`;
  }
  if (bytes >= 1024) {
    return `${Math.round(bytes / 1024)} KB`;
  }
  return `${bytes} B`;
};

const HUMAN_OPTION_FIELDS = new Map<string, string>([
  ["title", "title"],
  ["madeForKids", "audience (made for kids)"],
  ["privacyLevel", "visibility"],
  ["boardId", "board ID"],
]);

const humanOptionField = (field: string): string => HUMAN_OPTION_FIELDS.get(field) ?? field;

export interface PlatformTextBudget {
  readonly platform: PlatformName;
  readonly label: string;
  readonly length: number;
  readonly maximum: number;
  readonly over: boolean;
  readonly near: boolean;
  readonly mediaRequired: boolean;
  readonly missingMedia: boolean;
  readonly blocking: boolean;
  readonly issues: ReadonlyArray<string>;
}

export interface ComposerNotice {
  readonly id: string;
  readonly severity: "info" | "warning" | "error";
  readonly message: string;
}

export interface PostComposerGuidance {
  /** Tightest active platform character budget (lowest remaining room). */
  readonly tightest: PlatformTextBudget | null;
  /** Per-platform budgets for every distinct selected social platform. */
  readonly budgets: ReadonlyArray<PlatformTextBudget>;
  /** Actionable, domain-grounded platform constraints for the current draft. */
  readonly notices: ReadonlyArray<ComposerNotice>;
  /** Whether publishing or scheduling right now would fail a platform check. */
  readonly blocksSchedule: boolean;
}

/**
 * Evaluates live social-post rules directly from `peal-domain-publishing`
 * (`Rules/PostText`, `Rules/MediaType`, `Rules/OptionProblems`) across all
 * selected platforms so the composer surfaces exact character budgets,
 * media requirements, supported file formats, byte limits, video/mix limits,
 * forbidden characters, hashtag/mention/link ceilings, and required platform options.
 */
export const evaluatePostGuidance = (
  text: string,
  platforms: ReadonlyArray<Platform | null>,
  mediaInput: PostMediaInput = false,
  requiredOptions?: RequiredPlatformOptions,
): PostComposerGuidance => {
  const uniquePlatforms: Array<PlatformName> = [];
  for (const raw of platforms) {
    const p = asPublishingPlatform(raw);
    if (p !== null && !uniquePlatforms.includes(p)) {
      uniquePlatforms.push(p);
    }
  }

  if (uniquePlatforms.length === 0) {
    return { tightest: null, budgets: [], notices: [], blocksSchedule: false };
  }

  let mediaCount = 0;
  let mediaFiles: ReadonlyArray<AttachedMediaMeta> = [];
  if (mediaInput === true) {
    mediaCount = 1;
  } else if (mediaInput !== false) {
    mediaCount = mediaInput.count;
    mediaFiles = mediaInput.files ?? [];
  }
  const hasMedia = mediaCount > 0;

  const budgets: Array<PlatformTextBudget> = [];
  const mediaRequiredLabels: Array<string> = [];
  const notices: Array<ComposerNotice> = [];
  let blocksSchedule = false;

  const hashtagCount = countHashtags(text);
  const mentionCount = countMentions(text);
  const linkCount = countLinks(text);

  for (const platform of uniquePlatforms) {
    const targetOpts =
      requiredOptions !== undefined
        ? buildTargetOptionsForPlatform(platform, requiredOptions)
        : undefined;
    const rules = rulesFor(platform, targetOpts);
    const label = platformMeta[platform].label;

    const platformIssues: Array<string> = [];
    let platformBlocking = false;

    const pushBlockingIssue = (
      noticeId: string,
      message: string,
      severity: "warning" | "error" = "error",
    ): void => {
      platformBlocking = true;
      blocksSchedule = true;
      if (!platformIssues.includes(message)) {
        platformIssues.push(message);
      }
      notices.push({ id: noticeId, severity, message });
    };

    // 1. Media required (and video-only hint when platform only accepts video)
    const missingMedia = rules.mediaRequired && !hasMedia;
    if (missingMedia) {
      mediaRequiredLabels.push(label);
      const allowedFormats = rules.media !== undefined ? Object.keys(rules.media.formats) : [];
      const videoOnly =
        allowedFormats.length > 0 && allowedFormats.every((mime) => mime.startsWith("video/"));
      platformBlocking = true;
      blocksSchedule = true;
      platformIssues.push(
        videoOnly
          ? t("composer.rules.videoNeeded", {
              formats: allowedFormats.map(shortMimeLabel).join("/"),
            })
          : t("composer.rules.mediaNeeded"),
      );
    }

    // 2. Maximum media count
    if (rules.maxMedia !== undefined && mediaCount > rules.maxMedia) {
      pushBlockingIssue(
        `max-media-${platform}`,
        t("composer.rules.tooManyMedia", { max: rules.maxMedia, count: mediaCount }),
      );
    }

    // 3. Per-file media format, size, maxMediaWith, total size, video count & mixing
    if (mediaFiles.length > 0) {
      const mediaRules = rules.media;
      if (mediaRules === undefined) {
        const docs = mediaFiles.filter(
          (f) => isMediaType(f.contentType) && kindOf(f.contentType) === "document",
        );
        if (docs.length > 0) {
          pushBlockingIssue(
            `media-doc-${platform}`,
            t("composer.rules.unsupportedType", {
              type: shortMimeLabel(docs[0]!.contentType),
              allowed: "JPEG, PNG, MP4",
            }),
          );
        }
      } else {
        const allowedList = Object.keys(mediaRules.formats).map(shortMimeLabel).join(", ");
        let videoCount = 0;
        let totalBytes = 0;

        for (const file of mediaFiles) {
          totalBytes += file.byteSize;
          if (isMediaType(file.contentType) && kindOf(file.contentType) === "video") {
            videoCount += 1;
          }
          const limits = isMediaType(file.contentType)
            ? mediaRules.formats[file.contentType]
            : undefined;
          if (limits === undefined) {
            pushBlockingIssue(
              `media-type-${platform}-${file.assetId}`,
              t("composer.rules.unsupportedType", {
                type: shortMimeLabel(file.contentType),
                allowed: allowedList,
              }),
            );
            continue;
          }
          if (limits.maxByteSize !== undefined && file.byteSize > limits.maxByteSize) {
            pushBlockingIssue(
              `media-large-${platform}-${file.assetId}`,
              t("composer.rules.fileTooLarge", {
                size: formatBytesShort(file.byteSize),
                max: formatBytesShort(limits.maxByteSize),
              }),
            );
          }
          if (limits.minByteSize !== undefined && file.byteSize < limits.minByteSize) {
            pushBlockingIssue(
              `media-small-${platform}-${file.assetId}`,
              t("composer.rules.fileTooSmall", {
                size: formatBytesShort(file.byteSize),
                min: formatBytesShort(limits.minByteSize),
              }),
            );
          }
          if (limits.maxMediaWith !== undefined && mediaCount > limits.maxMediaWith) {
            pushBlockingIssue(
              `media-alone-${platform}-${file.assetId}`,
              t("composer.rules.mediaAlone", {
                type: shortMimeLabel(file.contentType),
                max: limits.maxMediaWith,
              }),
            );
          }
        }

        if (mediaRules.maxTotalByteSize !== undefined && totalBytes > mediaRules.maxTotalByteSize) {
          pushBlockingIssue(
            `media-total-${platform}`,
            t("composer.rules.totalTooLarge", {
              size: formatBytesShort(totalBytes),
              max: formatBytesShort(mediaRules.maxTotalByteSize),
            }),
          );
        }

        if (mediaRules.maxVideos !== undefined && videoCount > mediaRules.maxVideos) {
          pushBlockingIssue(
            `media-videos-${platform}`,
            t("composer.rules.tooManyVideos", { max: mediaRules.maxVideos, count: videoCount }),
          );
        }

        if (!mediaRules.mixesKinds && videoCount > 0 && videoCount < mediaFiles.length) {
          pushBlockingIssue(`media-mixed-${platform}`, t("composer.rules.mixedMedia"));
        }
      }
    }

    // 4. Text limits (exact platform unit + caption adjustment when media is attached)
    const limits = textLimitsOf(rules, hasMedia);
    let platformWorst: PlatformTextBudget | null = null;
    for (const limit of limits) {
      const length = measureText(text, limit.unit);
      const ratio = limit.maximum > 0 ? length / limit.maximum : 0;
      const candidate: PlatformTextBudget = {
        platform,
        label,
        length,
        maximum: limit.maximum,
        over: length > limit.maximum,
        near: length <= limit.maximum && ratio >= 0.85,
        mediaRequired: rules.mediaRequired,
        missingMedia,
        blocking: platformBlocking || length > limit.maximum,
        issues: platformIssues,
      };
      if (
        platformWorst === null ||
        candidate.maximum - candidate.length < platformWorst.maximum - platformWorst.length
      ) {
        platformWorst = candidate;
      }
    }

    if (platformWorst !== null) {
      if (platformWorst.over) {
        pushBlockingIssue(
          `over-${platform}`,
          t("composer.rule.textOver", {
            platform: label,
            count: platformWorst.length,
            max: platformWorst.maximum,
          }),
        );
      }
    }

    // 5. Forbidden characters
    const forbidden = (rules.forbiddenCharacters ?? []).filter((ch) => text.includes(ch));
    if (forbidden.length > 0) {
      pushBlockingIssue(
        `forbidden-${platform}`,
        t("composer.rule.forbiddenChars", {
          platform: label,
          chars: forbidden.join(" "),
        }),
      );
    }

    // 6. Hashtags, mentions, links
    if (rules.maxHashtags !== undefined && hashtagCount > rules.maxHashtags) {
      pushBlockingIssue(
        `hashtags-${platform}`,
        t("composer.rule.tooManyHashtags", {
          platform: label,
          count: hashtagCount,
          max: rules.maxHashtags,
        }),
      );
    }

    if (rules.maxMentions !== undefined && mentionCount > rules.maxMentions) {
      pushBlockingIssue(
        `mentions-${platform}`,
        t("composer.rule.tooManyMentions", {
          platform: label,
          count: mentionCount,
          max: rules.maxMentions,
        }),
      );
    }

    if (rules.maxLinks !== undefined && linkCount > rules.maxLinks) {
      pushBlockingIssue(
        `links-${platform}`,
        t("composer.rule.tooManyLinks", {
          platform: label,
          count: linkCount,
          max: rules.maxLinks,
        }),
      );
    }

    // 7. Required platform-specific options (YouTube, TikTok, Pinterest)
    const problems = optionProblems(platform, targetOpts);
    for (const problem of problems) {
      const fieldName = humanOptionField(problem.field);
      if (problem._tag === "missing") {
        pushBlockingIssue(
          `opt-missing-${platform}-${problem.field}`,
          t("composer.rules.optionMissing", { field: fieldName }),
        );
      } else if (problem._tag === "tooLong") {
        pushBlockingIssue(
          `opt-long-${platform}-${problem.field}`,
          t("composer.rules.optionTooLong", {
            field: fieldName,
            count: problem.length,
            max: problem.maximum,
          }),
        );
      } else {
        pushBlockingIssue(
          `opt-invalid-${platform}-${problem.field}`,
          t("composer.rules.optionInvalid", { field: fieldName }),
        );
      }
    }

    if (platformWorst !== null) {
      budgets.push({
        ...platformWorst,
        blocking: platformBlocking,
        issues: platformIssues,
      });
    }
  }

  if (mediaRequiredLabels.length > 0) {
    notices.unshift({
      id: "media-required",
      severity: "warning",
      message: t("composer.rule.mediaRequired", {
        platforms: mediaRequiredLabels.join(", "),
      }),
    });
  }

  let tightest: PlatformTextBudget | null = null;
  for (const budget of budgets) {
    if (tightest === null || budget.maximum - budget.length < tightest.maximum - tightest.length) {
      tightest = budget;
    }
  }

  return { tightest, budgets, notices, blocksSchedule };
};

/**
 * Shared mapper turning `PostComposerGuidance` into `ComposerRuleItem` rows
 * so both `QuickPostDialog`'s `ComposerRulesPopover` and `PostDocumentEditor`'s
 * `Delivery targets` render the exact same domain constraints.
 */
export const buildPostRuleItems = (
  guidance: PostComposerGuidance,
  hasMedia: boolean,
): Array<ComposerRuleItem> =>
  guidance.budgets.map((budget) => {
    let status: "ok" | "warning" | "error" = "ok";
    if (budget.blocking) {
      status = "error";
    } else if (budget.near) {
      status = "warning";
    }
    let detail: string | undefined;
    if (budget.issues.length > 0) {
      detail = budget.issues.join(" · ");
    } else if (budget.mediaRequired && hasMedia) {
      detail = t("composer.rules.mediaAttached");
    }
    return {
      id: budget.platform,
      platform: budget.platform,
      title: budget.label,
      metric: `${budget.length}/${budget.maximum}`,
      ...(detail !== undefined ? { detail } : {}),
      status,
    };
  });

export const summarizeRuleStatus = (
  items: ReadonlyArray<ComposerRuleItem>,
): "ok" | "warning" | "error" => {
  if (items.some((item) => item.status === "error")) {
    return "error";
  }
  if (items.some((item) => item.status === "warning")) {
    return "warning";
  }
  return "ok";
};

/** Formats a server-side `ContentRejected` violation into a concise human message. */
export const formatPublishingViolation = (violation: Violation): string => {
  const platformLabel =
    "platform" in violation ? platformMeta[violation.platform].label : "Platform";
  return Match.valueTags(violation, {
    textTooLong: ({ length, maximum }) =>
      t("composer.rule.textOver", { platform: platformLabel, count: length, max: maximum }),
    forbiddenCharacters: ({ characters }) =>
      t("composer.rule.forbiddenChars", {
        platform: platformLabel,
        chars: characters.join(" "),
      }),
    mediaRequired: () => t("composer.rule.mediaRequired", { platforms: platformLabel }),
    tooManyMedia: ({ count, maximum }) =>
      `${platformLabel}: ${t("composer.rules.tooManyMedia", { count, max: maximum })}`,
    tooManyHashtags: ({ count, maximum }) =>
      t("composer.rule.tooManyHashtags", { platform: platformLabel, count, max: maximum }),
    tooManyMentions: ({ count, maximum }) =>
      t("composer.rule.tooManyMentions", { platform: platformLabel, count, max: maximum }),
    tooManyLinks: ({ count, maximum }) =>
      t("composer.rule.tooManyLinks", { platform: platformLabel, count, max: maximum }),
    tooManyVideos: ({ count, maximum }) =>
      `${platformLabel}: ${t("composer.rules.tooManyVideos", { count, max: maximum })}`,
    mixedMedia: () => `${platformLabel}: ${t("composer.rules.mixedMedia")}`,
    mediaTypeUnsupported: ({ contentType }) =>
      `${platformLabel}: ${shortMimeLabel(contentType)} is not supported`,
    mediaTooLarge: ({ byteSize, maximum }) =>
      `${platformLabel}: ${t("composer.rules.fileTooLarge", { size: formatBytesShort(byteSize), max: formatBytesShort(maximum) })}`,
    mediaTooSmall: ({ byteSize, minimum }) =>
      `${platformLabel}: ${t("composer.rules.fileTooSmall", { size: formatBytesShort(byteSize), min: formatBytesShort(minimum) })}`,
    mediaTotalTooLarge: ({ total, maximum }) =>
      `${platformLabel}: ${t("composer.rules.totalTooLarge", { size: formatBytesShort(total), max: formatBytesShort(maximum) })}`,
    optionMissing: ({ field }) =>
      `${platformLabel}: ${t("composer.rules.optionMissing", { field: humanOptionField(field) })}`,
    optionInvalid: ({ field }) =>
      `${platformLabel}: ${t("composer.rules.optionInvalid", { field: humanOptionField(field) })}`,
    optionTooLong: ({ field, length, maximum }) =>
      `${platformLabel}: ${t("composer.rules.optionTooLong", { field: humanOptionField(field), count: length, max: maximum })}`,
    empty: () => t("posts.composer.emptyBody"),
    videoTooLong: () => `${platformLabel}: video is longer than allowed`,
    videoTooShort: () => `${platformLabel}: video is shorter than allowed`,
    tooManyPixels: () => `${platformLabel}: image resolution exceeds limit`,
    sideOutOfRange: () => `${platformLabel}: media dimensions are out of range`,
    sideSumTooLarge: () => `${platformLabel}: image dimensions exceed limit`,
    aspectRatioUnsupported: () => `${platformLabel}: media aspect ratio is not supported`,
    altTextTooLong: () => `${platformLabel}: alt text exceeds maximum length`,
    tooManyParts: () => `${platformLabel}: too many thread parts`,
    commentsTurnedOff: () => `${platformLabel}: comments are disabled for this post`,
    pollNotSupported: () => `${platformLabel}: polls are not supported`,
    pollChoiceCount: () => `${platformLabel}: invalid number of poll choices`,
    pollChoiceLength: () => `${platformLabel}: poll choice is too long`,
    pollChoiceRepeated: () => `${platformLabel}: poll choices must be unique`,
    pollDurationOutOfRange: () => `${platformLabel}: poll duration is out of range`,
    pollMultipleChoice: () => `${platformLabel}: multiple choice polls are not supported`,
    pollWithMedia: () => `${platformLabel}: cannot combine a poll with media`,
    overrideWithoutSocialAccount: () => t("composer.rules.fixBeforeSend"),
    optionsForOtherPlatform: () => t("composer.rules.fixBeforeSend"),
  });
};

export interface BlogComposerGuidance {
  readonly maxTitleLength: number;
  readonly maxExcerptLength: number;
  readonly maxTags: number;
  readonly maxCategories: number;
  readonly takesFuture: boolean;
  readonly invalidTags: ReadonlyArray<string>;
  readonly tagHint: string | undefined;
  readonly notices: ReadonlyArray<ComposerNotice>;
}

/**
 * Evaluates live blog-article rules directly from `peal-domain-blogs/Article/SiteRules`
 * for WordPress, WordPress.com, DEV, and Hashnode so authors see exact tag format
 * constraints, title/excerpt limits, and scheduling capabilities per site.
 */
export const evaluateBlogGuidance = (input: {
  readonly platform: SitePlatform;
  readonly title: string;
  readonly excerpt: string;
  readonly tags: ReadonlyArray<string>;
  readonly categories: ReadonlyArray<string>;
}): BlogComposerGuidance => {
  const rules = blogRulesOf[input.platform];
  const label = platformMeta[input.platform].label;
  const invalidTags = input.tags.filter((tag) => !rules.takesTag(tag));
  const notices: Array<ComposerNotice> = [];

  if (input.title.length > rules.maxTitleLength) {
    notices.push({
      id: "blog-title-too-long",
      severity: "error",
      message: t("composer.rule.blogTitleOver", {
        platform: label,
        count: input.title.length,
        max: rules.maxTitleLength,
      }),
    });
  }

  if (input.excerpt.length > maxExcerptLength) {
    notices.push({
      id: "blog-excerpt-too-long",
      severity: "error",
      message: t("composer.rule.blogExcerptOver", {
        count: input.excerpt.length,
        max: maxExcerptLength,
      }),
    });
  }

  if (input.tags.length > rules.maxTags) {
    notices.push({
      id: "blog-tags-over",
      severity: "error",
      message: t("composer.rule.blogTagsOver", {
        platform: label,
        count: input.tags.length,
        max: rules.maxTags,
      }),
    });
  }

  if (invalidTags.length > 0) {
    notices.push({
      id: "blog-tags-invalid",
      severity: "error",
      message:
        input.platform === "devto"
          ? t("composer.rule.devtoTagInvalid", { tags: invalidTags.join(", ") })
          : t("composer.rule.blogTagInvalid", { platform: label, tags: invalidTags.join(", ") }),
    });
  }

  if (rules.maxCategories > 0 && input.categories.length > rules.maxCategories) {
    notices.push({
      id: "blog-categories-over",
      severity: "error",
      message: t("composer.rule.blogCategoriesOver", {
        platform: label,
        count: input.categories.length,
        max: rules.maxCategories,
      }),
    });
  }

  let tagHint: string | undefined;
  if (input.platform === "devto") {
    tagHint = t("composer.rule.devtoTagHint");
  } else if (input.platform === "hashnode") {
    tagHint = t("composer.rule.hashnodeTagHint");
  }

  return {
    maxTitleLength: rules.maxTitleLength,
    maxExcerptLength,
    maxTags: rules.maxTags,
    maxCategories: rules.maxCategories,
    takesFuture: rules.takesFuture,
    invalidTags,
    tagHint,
    notices,
  };
};
