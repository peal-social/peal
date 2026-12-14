import {
  maxExcerptLength,
  rulesOf as blogRulesOf,
  type SitePlatform,
} from "peal-domain-blogs/Article/SiteRules";
import type { PlatformName } from "peal-domain-publishing/Rules/PlatformName";
import {
  countHashtags,
  countLinks,
  countMentions,
  measureText,
  rulesFor,
  textLimitsOf,
} from "peal-domain-publishing/Rules/PostText";
import type { Platform } from "peal-domain-social-accounts/Platform";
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

const asPublishingPlatform = (platform: Platform | null): PlatformName | null =>
  platform !== null && SOCIAL_PLATFORMS.has(platform) ? (platform as PlatformName) : null;

export interface PlatformTextBudget {
  readonly platform: PlatformName;
  readonly label: string;
  readonly length: number;
  readonly maximum: number;
  readonly over: boolean;
  readonly near: boolean;
  readonly mediaRequired: boolean;
  readonly missingMedia: boolean;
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
  /** Whether scheduling right now would fail a platform check. */
  readonly blocksSchedule: boolean;
}

/**
 * Evaluates live social-post rules directly from `peal-domain-publishing/Rules/PostText`
 * across all selected platforms so the composer surfaces exact character counts,
 * media requirements, forbidden characters, and hashtag/mention/link ceilings.
 */
export const evaluatePostGuidance = (
  text: string,
  platforms: ReadonlyArray<Platform | null>,
  hasMedia = false,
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

  const budgets: Array<PlatformTextBudget> = [];
  const mediaRequiredLabels: Array<string> = [];
  const notices: Array<ComposerNotice> = [];
  let blocksSchedule = false;

  const hashtagCount = countHashtags(text);
  const mentionCount = countMentions(text);
  const linkCount = countLinks(text);

  for (const platform of uniquePlatforms) {
    const rules = rulesFor(platform, undefined);
    const label = platformMeta[platform].label;

    const platformIssues: Array<string> = [];
    const missingMedia = rules.mediaRequired && !hasMedia;
    if (missingMedia) {
      mediaRequiredLabels.push(label);
      platformIssues.push(t("composer.rules.mediaNeeded"));
      blocksSchedule = true;
    }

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
      budgets.push(platformWorst);
      if (platformWorst.over) {
        blocksSchedule = true;
        const msg = t("composer.rule.textOver", {
          platform: label,
          count: platformWorst.length,
          max: platformWorst.maximum,
        });
        platformIssues.push(msg);
        notices.push({
          id: `over-${platform}`,
          severity: "error",
          message: msg,
        });
      }
    }

    const forbidden = (rules.forbiddenCharacters ?? []).filter((ch) => text.includes(ch));
    if (forbidden.length > 0) {
      blocksSchedule = true;
      const msg = t("composer.rule.forbiddenChars", {
        platform: label,
        chars: forbidden.join(" "),
      });
      platformIssues.push(msg);
      notices.push({
        id: `forbidden-${platform}`,
        severity: "error",
        message: msg,
      });
    }

    if (rules.maxHashtags !== undefined && hashtagCount > rules.maxHashtags) {
      blocksSchedule = true;
      const msg = t("composer.rule.tooManyHashtags", {
        platform: label,
        count: hashtagCount,
        max: rules.maxHashtags,
      });
      platformIssues.push(msg);
      notices.push({
        id: `hashtags-${platform}`,
        severity: "error",
        message: msg,
      });
    }

    if (rules.maxMentions !== undefined && mentionCount > rules.maxMentions) {
      blocksSchedule = true;
      const msg = t("composer.rule.tooManyMentions", {
        platform: label,
        count: mentionCount,
        max: rules.maxMentions,
      });
      platformIssues.push(msg);
      notices.push({
        id: `mentions-${platform}`,
        severity: "error",
        message: msg,
      });
    }

    if (rules.maxLinks !== undefined && linkCount > rules.maxLinks) {
      blocksSchedule = true;
      const msg = t("composer.rule.tooManyLinks", {
        platform: label,
        count: linkCount,
        max: rules.maxLinks,
      });
      platformIssues.push(msg);
      notices.push({
        id: `links-${platform}`,
        severity: "error",
        message: msg,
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
