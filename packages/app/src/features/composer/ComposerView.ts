import type { SocialPlatform } from "@peal/shared/Platforms";
import { allSocialPlatforms } from "@peal/shared/Platforms";
import {
  measureText,
  platformRules,
  validatePostPart,
  validateTikTokDisclosures,
  xLinksIn,
} from "@peal/shared/PostText";
import { xApiCostCents } from "@peal/shared/Pricing";
import { maxTikTokPhotoTitleLength } from "@peal/shared/TargetOptions";
import {
  cx,
  formatMediaType,
  formatUsdCents,
  initialsOf,
  pealButton,
  pealCallout,
  pealCard,
  pealIcon,
  pealIcons,
  pealInput,
  pealPlatformIcon,
  pealSegmented,
  pealSelect,
  pealSwitch,
  pealTextarea,
  socialPlatformMeta,
} from "@peal/ui/app";
import * as Array from "effect/Array";
import { pipe } from "effect/Function";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import type { Html } from "effect/ui/html";
import { parseDimensionsString, parseDurationLabelMs } from "../../app/AppHelpers.ts";
import { DEFAULT_LIST_PAGE_SIZE, showMoreLabel } from "../../app/ListWindow.ts";
import {
  defaultFutureScheduleInZone,
  formatDateTimeInZone,
  utcToLocalDateTimeInput,
  validateScheduleForPublish,
} from "../../app/ScheduleTime.ts";

export const COMPOSER_MEDIA_PAGE_SIZE = DEFAULT_LIST_PAGE_SIZE;
import type { SectionNoticeContent } from "../../app/views/SectionNotice.ts";
import type { PreservedPostPart } from "../../state/PreservedPostParts.ts";
import { platformVersionSummary, PreservedPostParts } from "../../state/PreservedPostParts.ts";
import { toReviewTarget } from "../../state/ReviewContent.ts";
import { resolveTargetAccountsForPlatform } from "../../state/TargetAccounts.ts";
import {
  firstLoadedOptions,
  keptOptions,
  LoadedSettings,
  savedOptionIssues,
} from "../../state/TargetSettings.ts";
import type { SampleConnection, SampleMediaAsset } from "../../state/WorkspaceData.ts";
import {
  ComposerThreadsOptions,
  ComposerTikTokOptions,
  ComposerYouTubeOptions,
  TargetFirstComment,
} from "../../state/WorkspaceData.ts";
import {
  formatFirstCommentLines,
  hasDistinctOrSubsetTargetComments,
} from "../publish/FirstCommentDisplay.ts";
import type { ReviewMediaItem } from "../review/PostVersions.ts";
import {
  renderMediaAttachment,
  renderOwnVersion,
  reviewTargetLabel,
} from "../review/PostVersions.ts";
import { settingsDisclosure } from "../settings/SettingsDisclosure.ts";
import { plainIssue } from "./IssueCopy.ts";
import type { ThreadsPlacePickerOptions } from "./ThreadsPlacePicker.ts";
import { threadsPlacePicker } from "./ThreadsPlacePicker.ts";
import {
  TIKTOK_BRANDED_CANNOT_BE_PRIVATE,
  TIKTOK_DISCLOSURE_INCOMPLETE,
  tikTokConsent,
  tikTokDisclosureOf,
} from "./TikTokConsent.ts";

export const ComposerDraft = Schema.Struct({
  /**
   * The alt text of the files the post was saved with, empty for none, so saving leaves it as it
   * is. A file that isn't in here takes its alt text from the media library.
   */
  altTextByMediaId: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  /** Set while the post is approved: scheduling it without a change publishes this revision. */
  approvedRevision: Schema.optional(Schema.Int),
  dayOfWeek: Schema.Literals(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]),
  editingPostId: Schema.NullOr(Schema.String),
  firstComment: Schema.String,
  instagramFormat: Schema.Literals(["feed", "reel", "story"]),
  loadedSettings: Schema.optional(LoadedSettings),
  mediaIds: Schema.Array(Schema.String),
  pendingPostId: Schema.optional(Schema.NullOr(Schema.String)),
  platforms: Schema.Array(
    Schema.Literals([
      "linkedin",
      "x",
      "instagram",
      "facebook",
      "tiktok",
      "youtube",
      "threads",
      "bluesky",
    ]),
  ),
  preservedParts: Schema.optional(PreservedPostParts),
  scheduledAt: Schema.optional(Schema.NullOr(Schema.String)),
  scheduledAtLabel: Schema.String,
  scheduledAtLocal: Schema.optional(Schema.String),
  targetFirstComments: Schema.optional(Schema.Array(TargetFirstComment)),
  targetIdByKey: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  text: Schema.String,
  threadFollowUp: Schema.String,
  threadsOptions: Schema.optional(ComposerThreadsOptions),
  tiktokMode: Schema.Literals(["directPost", "draftInbox"]),
  tiktokOptions: Schema.optional(ComposerTikTokOptions),
  title: Schema.String,
  xLinkCapConfirmed: Schema.Boolean,
  xOverrideText: Schema.String,
  xThreadFollowUpOverride: Schema.optional(Schema.NullOr(Schema.String)),
  youtubeOptions: Schema.optional(ComposerYouTubeOptions),
});
export type ComposerDraft = typeof ComposerDraft.Type;

const DEFAULT_PREFERRED_PLATFORMS: readonly SocialPlatform[] = ["linkedin", "x", "bluesky"];

export const makeDefaultComposerDraft = (
  connections?: readonly SampleConnection[],
  timeZone = "UTC",
  nowMs?: number,
): ComposerDraft => {
  let platforms: SocialPlatform[];
  if (connections === undefined) {
    platforms = [...DEFAULT_PREFERRED_PLATFORMS];
  } else if (Array.isReadonlyArrayEmpty(connections)) {
    platforms = [];
  } else {
    const connectedSet = new Set(connections.map((item) => item.platform));
    const preferred = DEFAULT_PREFERRED_PLATFORMS.filter((platform) => connectedSet.has(platform));
    if (Array.isReadonlyArrayNonEmpty(preferred)) {
      platforms = preferred;
    } else if (connections[0] !== undefined) {
      platforms = [connections[0].platform];
    } else {
      platforms = [];
    }
  }

  const defaultSchedule = defaultFutureScheduleInZone(timeZone, nowMs);

  return {
    dayOfWeek: defaultSchedule.dayOfWeek,
    editingPostId: null,
    firstComment: "",
    instagramFormat: "feed",
    mediaIds: [],
    pendingPostId: null,
    platforms,
    scheduledAt: defaultSchedule.scheduledAt,
    scheduledAtLabel: defaultSchedule.scheduledAtLabel,
    scheduledAtLocal: defaultSchedule.scheduledAtLocal,
    text: "",
    threadFollowUp: "",
    tiktokMode: "directPost",
    title: "",
    xLinkCapConfirmed: false,
    xOverrideText: "",
    xThreadFollowUpOverride: null,
  };
};

interface TikTokCreatorInfo {
  readonly canPost: boolean;
  readonly cannotPostReason?: string | null | undefined;
  readonly commentDisabled: boolean;
  readonly creatorNickname: string | null;
  readonly creatorUsername: string | null;
  readonly duetDisabled: boolean;
  readonly maxVideoPostDurationSec: number | null;
  readonly privacyLevelOptions: readonly string[];
  readonly stitchDisabled: boolean;
}

type TikTokCreatorInfoStatus = "idle" | "loading" | "loaded" | "error";

interface ComposerEvaluationContext {
  /** False when Peal doesn't know which accounts are connected. */
  readonly connectionsLoaded?: boolean;
  readonly isLiveMode?: boolean;
  readonly tiktokCreatorInfoError?: string | null;
  readonly tiktokCreatorInfoStatus?: TikTokCreatorInfoStatus;
}

export interface ComposerViewOptions<M> {
  readonly connections: readonly SampleConnection[];
  /** Shown instead of "Connect an account to post" when the connections haven't loaded. */
  readonly connectionsNotice?: SectionNoticeContent<M>;
  readonly draft: ComposerDraft;
  readonly mediaAssets: readonly SampleMediaAsset[];
  /** Shown instead of the empty media list when the files haven't loaded. */
  readonly mediaNotice?: SectionNoticeContent<M>;
  readonly mediaVisibleCount?: number;
  readonly onChangeFirstComment: (value: string) => M;
  readonly onChangeInstagramFormat: (format: "feed" | "reel" | "story") => M;
  readonly onChangeScheduledAt: (value: string) => M;
  readonly onChangeText: (value: string) => M;
  readonly onChangeThreadFollowUp: (value: string) => M;
  readonly onChangeTiktokMode: (mode: "directPost" | "draftInbox") => M;
  readonly onChangeTiktokOptions?: (options: ComposerTikTokOptions) => M;
  readonly onChangeTitle: (value: string) => M;
  readonly onChangeXOverride: (value: string) => M;
  readonly onChangeYoutubeOptions?: (options: ComposerYouTubeOptions) => M;
  readonly onLoadMoreMedia?: M;
  readonly onMoveXLinkToReply: M;
  readonly onOpenConnections?: M;
  readonly onPickNextQueueSlot?: M;
  readonly onRemoveXLinksForCloud: M;
  readonly onRetryTikTokCreatorInfo?: M;
  readonly onSaveDraft: M;
  readonly onSchedulePost: M;
  readonly onSelectPreviewPlatform: (platform: SocialPlatform) => M;
  readonly onSubmitForReview: M;
  readonly onToggleMedia: (mediaId: string) => M;
  readonly onTogglePlatform: (platform: SocialPlatform) => M;
  readonly onToggleXLinkCapConfirmed: (confirmed: boolean) => M;
  readonly isLiveMode?: boolean;
  readonly isSaving?: boolean;
  /** Shown next to a post for X when the plan, and so what X allows on it, hasn't loaded. */
  readonly planNotice?: SectionNoticeContent<M>;
  readonly previewPlatform: SocialPlatform | null;
  /** Set on a server that can tag places on Threads. */
  readonly threadsPlaces?: ThreadsPlacePickerOptions<M>;
  readonly tiktokCreatorInfo?: TikTokCreatorInfo | null;
  readonly tiktokCreatorInfoError?: string | null;
  readonly tiktokCreatorInfoStatus?: TikTokCreatorInfoStatus;
  readonly timeZone: string;
  /** True on Peal Cloud unless the workspace uses BYO X App (`byoApp`) or self-hosted mode. */
  readonly xLinkPostsBlockedOnCloud: boolean;
  /** True on a Peal Cloud plan with no X posts (Free) when the workspace doesn't use its own X app. */
  readonly xPostsUnavailableOnPlan?: boolean;
  /** False when the server has not enabled Google's `youtube.force-ssl` comment scope. */
  readonly youtubeFirstCommentEnabled?: boolean;
}

const instagramFormatLabels: Readonly<Record<"feed" | "reel" | "story", string>> = {
  feed: "Feed / Carousel",
  reel: "Reel",
  story: "Story",
};

const sharedTextForPlatform = (draft: ComposerDraft, platform: SocialPlatform): string =>
  platform === "x" && draft.xOverrideText.trim().length > 0 ? draft.xOverrideText : draft.text;

const sharedFollowUpForPlatform = (draft: ComposerDraft, platform: SocialPlatform): string =>
  platform === "x" &&
  draft.xThreadFollowUpOverride !== undefined &&
  draft.xThreadFollowUpOverride !== null
    ? draft.xThreadFollowUpOverride
    : draft.threadFollowUp;

const sharedTrailingPartsForPlatform = (
  draft: ComposerDraft,
  platform: SocialPlatform,
): readonly PreservedPostPart[] =>
  platform === "x"
    ? (draft.preservedParts?.xTail ?? draft.preservedParts?.tail ?? []).slice(1)
    : (draft.preservedParts?.tail ?? []).slice(1);

const platformSummaryOf = (
  draft: ComposerDraft,
  platform: SocialPlatform,
  connections?: readonly SampleConnection[],
) =>
  platformVersionSummary({
    connections,
    platform,
    preserved: draft.preservedParts,
    targetFirstComments: draft.targetFirstComments,
    targetIdByKey: draft.targetIdByKey,
  });

const resolveSelectedMedia = (
  mediaIds: readonly string[],
  mediaAssets: readonly SampleMediaAsset[],
): readonly SampleMediaAsset[] => {
  if (Array.isReadonlyArrayEmpty(mediaIds)) {
    return [];
  }
  const selectedIds = new Set(mediaIds);

  return mediaAssets.filter((asset) => selectedIds.has(asset.id));
};

/** The files a person can attach or remove. An attached file that was deleted stays removable. */
const listComposerMedia = (
  mediaIds: readonly string[],
  mediaAssets: readonly SampleMediaAsset[],
): readonly { readonly detail: string; readonly id: string; readonly name: string }[] => {
  const listedIds = new Set(mediaAssets.map((asset) => asset.id));

  return [
    ...pipe(
      mediaIds,
      Array.filter((id) => !listedIds.has(id)),
      Array.map((id) => ({
        detail: "Deleted, or too old for this list. Remove it if you can't save the post.",
        id,
        name: "File not in this list",
      })),
    ),
    ...mediaAssets.map((asset) => ({
      detail: `${formatMediaType(asset.contentType)} · ${asset.dimensions}`,
      id: asset.id,
      name: asset.filename,
    })),
  ];
};

const toMediaValidationInputs = (
  assets: readonly SampleMediaAsset[],
  altTextByMediaId?: Readonly<Record<string, string>>,
) =>
  assets.map((asset) => {
    const parsedDims =
      asset.width !== undefined && asset.height !== undefined
        ? { height: asset.height, width: asset.width }
        : parseDimensionsString(asset.dimensions);
    const width = asset.width ?? parsedDims.width;
    const height = asset.height ?? parsedDims.height;
    const durationMs =
      asset.durationMs ??
      (asset.durationLabel !== null ? parseDurationLabelMs(asset.durationLabel) : undefined);

    return {
      altText: altTextByMediaId?.[asset.id] ?? asset.altText,
      byteSize: asset.byteSize,
      contentType: asset.contentType,
      ...(durationMs !== undefined ? { durationMs } : {}),
      ...(height !== undefined ? { height } : {}),
      ...(width !== undefined ? { width } : {}),
    };
  });

const hasVideoAsset = (assets: readonly SampleMediaAsset[]): boolean =>
  assets.some(
    (asset) => asset.contentType === "video/mp4" || asset.contentType === "video/quicktime",
  );

const preservedPartsCopy = (onlyXHasMore: boolean, primaryCount: number) => {
  const titlePrefix = onlyXHasMore ? "X: " : "";
  const subject = onlyXHasMore ? "The X version" : "This post";
  const title =
    primaryCount === 1
      ? `${titlePrefix}1 more part is kept`
      : `${titlePrefix}${String(primaryCount)} more parts are kept`;
  const body =
    primaryCount === 1
      ? `${subject} has more parts than the composer can edit. The 1 part after the self-reply is saved and published unchanged. Edit it through the API or MCP.`
      : `${subject} has more parts than the composer can edit. The ${String(primaryCount)} parts after the self-reply are saved and published unchanged. Edit them through the API or MCP.`;

  return { body, title };
};

const formatPreservedPartsNotice = (
  preserved: PreservedPostParts | undefined,
): { readonly body: string; readonly title: string } | null => {
  const sharedTrailing = Math.max(0, (preserved?.tail.length ?? 0) - 1);
  const xOwnTrailing =
    preserved?.xTail !== undefined ? Math.max(0, preserved.xTail.length - 1) : undefined;
  const onlyXHasMore = sharedTrailing === 0;
  const primaryCount = onlyXHasMore ? (xOwnTrailing ?? 0) : sharedTrailing;
  if (primaryCount === 0) {
    return null;
  }

  const { body: baseBody, title } = preservedPartsCopy(onlyXHasMore, primaryCount);

  if (sharedTrailing > 0 && xOwnTrailing !== undefined && xOwnTrailing !== sharedTrailing) {
    const xSuffix =
      xOwnTrailing === 0 ? " X keeps no extra parts." : ` X keeps its own ${String(xOwnTrailing)}.`;

    return { body: `${baseBody}${xSuffix}`, title };
  }

  return { body: baseBody, title };
};

const formatSinglePlatformOwnVersionNotice = (
  label: string,
  summary: ReturnType<typeof platformVersionSummary>,
): { readonly body: string; readonly title: string } => {
  const ownCount = summary.ownVersions.length;
  if (!summary.usesSharedContent) {
    return ownCount === 1
      ? {
          body: "It was set through the API or MCP. Changes to the text or media here do not apply to it.",
          title: `${label} has its own version`,
        }
      : {
          body: "They were set through the API or MCP. Changes to the text or media here do not apply to them.",
          title: `${String(ownCount)} ${label} accounts have their own versions`,
        };
  }

  return ownCount === 1
    ? {
        body: `It was set through the API or MCP. Changes to the text or media here apply only to your other ${label} ${summary.sharedAccountIds.length > 1 ? "accounts" : "account"}.`,
        title: `1 ${label} account has its own version`,
      }
    : {
        body: `They were set through the API or MCP. Changes to the text or media here apply only to ${label} accounts without their own version.`,
        title: `${String(ownCount)} ${label} accounts have their own versions`,
      };
};

const formatOwnVersionNotice = (
  draft: ComposerDraft,
  connections?: readonly SampleConnection[],
): { readonly body: string; readonly title: string } | null => {
  const summaries = draft.platforms
    .map((platform) => ({
      platform,
      summary: platformSummaryOf(draft, platform, connections),
    }))
    .filter(({ summary }) => summary.ownVersions.length > 0);
  if (Array.isReadonlyArrayEmpty(summaries)) {
    return null;
  }

  const first = summaries[0];
  if (summaries.length === 1 && first !== undefined) {
    return formatSinglePlatformOwnVersionNotice(
      socialPlatformMeta[first.platform].label,
      first.summary,
    );
  }

  const labels = summaries.map(({ platform }) => socialPlatformMeta[platform].label);
  const joined =
    labels.length === 2
      ? `${labels[0] ?? ""} and ${labels[1] ?? ""}`
      : `${labels.slice(0, -1).join(", ")} and ${labels.at(-1) ?? ""}`;
  const hasMixed = summaries.some(({ summary }) => summary.usesSharedContent);

  return {
    body: hasMixed
      ? "They were set through the API or MCP. Changes to the text or media here do not apply to accounts with their own version."
      : "They were set through the API or MCP. Changes to the text or media here do not apply to them.",
    title: `${joined} have their own versions`,
  };
};

/** The accounts a draft was written for that can't publish, and what happens on their networks. */
export const targetAccountChanges = (input: {
  readonly connections: readonly SampleConnection[];
  readonly platforms: readonly SocialPlatform[];
  readonly targetFirstComments?: readonly TargetFirstComment[] | undefined;
  readonly targetIdByKey?: Readonly<Record<string, string>> | undefined;
}): string | undefined => {
  const changes = input.platforms.flatMap((platform) => {
    const { accountIds, targetedIds, usedFallbackConnection } = resolveTargetAccountsForPlatform(
      platform,
      input.connections,
      input.targetIdByKey,
      input.targetFirstComments,
    );
    const missing = targetedIds.filter((id) => !accountIds.includes(id)).length;
    if (missing === 0) {
      return [];
    }

    const { label } = socialPlatformMeta[platform];
    const lost = `${String(missing)} ${label} ${missing === 1 ? "account" : "accounts"} can't publish`;
    const replacement = input.connections.find((item) => item.id === accountIds[0]);

    return [
      usedFallbackConnection && replacement !== undefined
        ? `${lost}, so the ${label} post goes to ${replacement.name} instead.`
        : `${lost} and won't get this post.`,
    ];
  });

  return Array.match(changes, { onEmpty: () => undefined, onNonEmpty: () => changes.join(" ") });
};

const describeSettings = (
  platform: SocialPlatform,
  options: Readonly<Record<string, unknown>>,
): string =>
  toReviewTarget({ options, platform })
    .settings.map(({ label, value }) => `${label} ${value}`)
    .join(", ");

/** Names every setting that goes out differently from what the composer shows. */
const formatKeptSettingsNotice = (
  draft: ComposerDraft,
  connections: readonly SampleConnection[],
): { readonly body: string; readonly title: string } | null => {
  const loaded = draft.loadedSettings;
  if (loaded === undefined) {
    return null;
  }

  const accounts = draft.platforms.flatMap((platform) => {
    const { accountIds, targetedIds, usedFallbackConnection } = resolveTargetAccountsForPlatform(
      platform,
      connections,
      draft.targetIdByKey,
      draft.targetFirstComments,
    );
    // An account that replaces the post's own ones takes the settings of the first of them.
    const sourceIds = usedFallbackConnection ? targetedIds.slice(0, 1) : accountIds;

    return sourceIds.map((sourceId, index) => {
      const { chosen, defaults } = keptOptions(`${platform}:${sourceId}`, loaded);
      const account = connections.find((item) => item.id === accountIds[index]);
      const name = `${socialPlatformMeta[platform].label}${account !== undefined ? ` (${account.name})` : ""}`;

      return {
        chosen: describeSettings(platform, chosen),
        defaults: describeSettings(
          platform,
          Record.map(defaults, (value) => value ?? "not set"),
        ),
        name,
      };
    });
  });
  const chosen = pipe(
    accounts,
    Array.filter((item) => item.chosen.length > 0),
    Array.map((item) => `${item.name}: ${item.chosen}.`),
  );
  const defaults = pipe(
    accounts,
    Array.filter((item) => item.defaults.length > 0),
    Array.map((item) => `Not set for ${item.name}, so the default applies: ${item.defaults}.`),
  );

  return chosen.length + defaults.length === 0
    ? null
    : {
        body: [
          ...chosen,
          ...(chosen.length > 0
            ? ["They were set through the API or MCP. Changes here do not apply to them."]
            : []),
          ...defaults,
          ...(defaults.length > 0
            ? ["Pick a setting for that network here to use what you see on it too."]
            : []),
        ].join(" "),
        title: "Some network settings are kept",
      };
};

interface PlatformValidationVariant {
  readonly followUp: string;
  /** Also true for a file that has not loaded or was deleted. */
  readonly hasMedia: boolean;
  readonly hasVideo: boolean;
  /** True for a version set through the API or MCP, which the composer cannot edit. */
  readonly isOwnVersion: boolean;
  readonly mediaInputs: ReturnType<typeof toMediaValidationInputs>;
  readonly text: string;
  readonly trailingParts: readonly PreservedPostPart[];
}

const buildPlatformValidationVariants = (input: {
  readonly connections?: readonly SampleConnection[] | undefined;
  readonly draft: ComposerDraft;
  readonly hasSelectedVideo: boolean;
  readonly mediaAssets: readonly SampleMediaAsset[];
  readonly platform: SocialPlatform;
  readonly selectedMediaInputs: ReturnType<typeof toMediaValidationInputs>;
}): readonly PlatformValidationVariant[] => {
  const summary = platformSummaryOf(input.draft, input.platform, input.connections);
  const variants: PlatformValidationVariant[] = [];

  if (summary.usesSharedContent) {
    variants.push({
      followUp: sharedFollowUpForPlatform(input.draft, input.platform),
      hasMedia: input.draft.mediaIds.length > 0,
      hasVideo: input.hasSelectedVideo,
      isOwnVersion: false,
      mediaInputs: input.selectedMediaInputs,
      text: sharedTextForPlatform(input.draft, input.platform),
      trailingParts: sharedTrailingPartsForPlatform(input.draft, input.platform),
    });
  }

  for (const own of summary.ownVersions) {
    const platformMedia = resolveSelectedMedia(own.parts[0]?.mediaIds ?? [], input.mediaAssets);
    variants.push({
      followUp: own.parts[1]?.text ?? "",
      hasMedia: (own.parts[0]?.mediaIds.length ?? 0) > 0,
      hasVideo: hasVideoAsset(platformMedia),
      isOwnVersion: true,
      mediaInputs: toMediaValidationInputs(platformMedia, own.parts[0]?.altTextByMediaId),
      text: own.parts[0]?.text ?? "",
      trailingParts: own.parts.slice(2),
    });
  }

  return variants;
};

const blockedXLinkIssue = (partNumber: number) => ({
  code: "trailing_part_x_link",
  message: `Part ${String(partNumber)} contains a link, and X posts can't have links. Edit it through the API or MCP.`,
});

const blockedOwnVersionXLinkIssues = (
  variant: PlatformValidationVariant,
): readonly { readonly code: string; readonly message: string }[] =>
  [variant.text, variant.followUp].flatMap((text, index) =>
    xLinksIn(text).length > 0 ? [blockedXLinkIssue(index + 1)] : [],
  );

const validateThreadTrailingParts = (input: {
  readonly followText: string;
  readonly platform: SocialPlatform;
  readonly primaryLimit:
    | { readonly maximum: number; readonly unit: Parameters<typeof measureText>[1] }
    | undefined;
  readonly trailingParts: readonly PreservedPostPart[];
  readonly xLinkPostsBlockedOnCloud: boolean;
}): readonly { readonly code: string; readonly message: string }[] => {
  const issues: { readonly code: string; readonly message: string }[] = [];
  const firstTrailingNumber = input.followText.length > 0 ? 3 : 2;
  const platformLabel = socialPlatformMeta[input.platform].label;

  for (const [index, part] of input.trailingParts.entries()) {
    const partNumber = index + firstTrailingNumber;
    if (input.primaryLimit !== undefined) {
      const partLength = measureText(part.text, input.primaryLimit.unit);
      if (partLength > input.primaryLimit.maximum) {
        issues.push({
          code: "trailing_part_too_long",
          message: `Part ${String(partNumber)} exceeds the ${platformLabel} limit (${String(partLength)} / ${String(input.primaryLimit.maximum)}). Edit it through the API or MCP.`,
        });
      }
    }
    if (
      input.platform === "x" &&
      input.xLinkPostsBlockedOnCloud &&
      xLinksIn(part.text).length > 0
    ) {
      issues.push(blockedXLinkIssue(partNumber));
    }
  }

  return issues;
};

const validatePlatformVariant = (input: {
  readonly draft: ComposerDraft;
  readonly instagramFormat: ComposerDraft["instagramFormat"];
  readonly isThreadPlatform: boolean;
  readonly platform: SocialPlatform;
  readonly primaryLimit:
    | { readonly maximum: number; readonly unit: Parameters<typeof measureText>[1] }
    | undefined;
  readonly targetOptions: Parameters<typeof validatePostPart>[3];
  readonly variant: PlatformValidationVariant;
  readonly xLinkPostsBlockedOnCloud: boolean;
}) => {
  const { variant } = input;
  const length =
    input.primaryLimit === undefined
      ? variant.text.length
      : measureText(variant.text, input.primaryLimit.unit);
  const issues: { readonly code: string; readonly message: string }[] = [
    ...validatePostPart(input.platform, variant.text, variant.mediaInputs, input.targetOptions),
    ...(input.draft.loadedSettings !== undefined
      ? savedOptionIssues(input.platform, input.draft, input.draft.loadedSettings, {
          mediaTypes: variant.mediaInputs.map(({ contentType }) => contentType),
          partCount:
            1 + (variant.followUp.trim().length > 0 ? 1 : 0) + variant.trailingParts.length,
          text: variant.text,
        })
      : []),
  ];

  if (input.platform === "instagram" && input.instagramFormat === "reel" && !variant.hasVideo) {
    issues.push({
      code: "instagram_reel_video_required",
      message: "Instagram Reels require at least one MP4 or MOV video attachment.",
    });
  }

  if (input.platform === "x" && variant.isOwnVersion && input.xLinkPostsBlockedOnCloud) {
    issues.push(...blockedOwnVersionXLinkIssues(variant));
  }

  if (input.isThreadPlatform) {
    const followText = variant.followUp.trim();
    if (followText.length > 0 && input.primaryLimit !== undefined) {
      const followLength = measureText(followText, input.primaryLimit.unit);
      if (followLength > input.primaryLimit.maximum) {
        issues.push({
          code: "followup_too_long",
          message: `Self-reply exceeds ${socialPlatformMeta[input.platform].label} limit (${String(followLength)} / ${String(input.primaryLimit.maximum)}).`,
        });
      }
    }

    issues.push(
      ...validateThreadTrailingParts({
        followText,
        platform: input.platform,
        primaryLimit: input.primaryLimit,
        trailingParts: variant.trailingParts,
        xLinkPostsBlockedOnCloud: input.xLinkPostsBlockedOnCloud,
      }),
    );
  }

  return { issues, length };
};

const deduplicateIssues = (
  issues: readonly { readonly code: string; readonly message: string }[],
): readonly { readonly code: string; readonly message: string }[] => {
  const seen = new Set<string>();
  const unique: { readonly code: string; readonly message: string }[] = [];
  for (const issue of issues) {
    const key = `${issue.code}:${issue.message}`;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(issue);
    }
  }

  return unique;
};

const renderPreviewTrailingParts = <M>(
  h: Html.H<M>,
  input: {
    readonly mediaAssets: readonly SampleMediaAsset[];
    readonly previewHasFollowUp: boolean;
    readonly previewTotalThreadParts: number;
    readonly previewTrailingParts: readonly PreservedPostPart[];
  },
) =>
  input.previewTrailingParts.map((part, index) => {
    const partNumber = index + (input.previewHasFollowUp ? 3 : 2);
    const partMedia = resolveSelectedMedia(part.mediaIds, input.mediaAssets);

    return h.div
      .key(`preview-trailing-${String(index)}`)
      .class("mt-3 border-t border-ui-border-base pt-3 txt-compact-xsmall text-ui-fg-subtle")
      .children(
        h.p
          .class("txt-compact-xsmall-plus text-ui-fg-muted")
          .children(`Self-reply · ${String(partNumber)}/${String(input.previewTotalThreadParts)}`),
        h.p
          .class("mt-0.5 whitespace-pre-wrap wrap-anywhere txt-small text-ui-fg-base")
          .children(part.text),
        partMedia.length > 0 &&
          h.div.class("mt-2 space-y-1").children(
            partMedia.map((asset) =>
              h.div
                .key(`preview-trailing-${String(index)}-media-${asset.id}`)
                .class(
                  "flex items-center justify-between gap-2 rounded-lg border border-ui-border-base bg-ui-bg-subtle px-2.5 py-1.5 txt-compact-xsmall",
                )
                .children(
                  h.span
                    .class("truncate txt-compact-xsmall-plus text-ui-fg-base")
                    .children(asset.filename),
                  h.span
                    .class("shrink-0 font-mono txt-compact-xsmall text-ui-fg-muted tabular-nums")
                    .children(asset.dimensions),
                ),
            ),
          ),
      );
  });

/** The versions of the previewed network that the preview itself doesn't show. */
const renderOtherVersions = <M>(
  h: Html.H<M>,
  input: {
    readonly connections: readonly SampleConnection[];
    readonly mediaAssets: readonly SampleMediaAsset[];
    readonly platform: SocialPlatform;
    readonly versions: ReturnType<typeof platformVersionSummary>["ownVersions"];
  },
) => {
  const mediaById = new Map<string, ReviewMediaItem>(
    input.mediaAssets.map((asset) => [asset.id, { ...asset, fileName: asset.filename }]),
  );

  return input.versions.map((version) => {
    const handle = input.connections.find((item) => item.id === version.accountId)?.handle;
    const label = reviewTargetLabel({
      accountId: version.accountId,
      ...(handle !== undefined ? { accountLabel: handle } : {}),
      platform: input.platform,
    });

    return renderOwnVersion(h, {
      heading: `Own version for ${label}`,
      keyPrefix: `preview-own-${version.accountId}`,
      network: socialPlatformMeta[input.platform].label,
      parts: version.parts,
      renderMedia: (mediaId, key, altText) =>
        renderMediaAttachment(h, {
          key,
          mediaId,
          ownAltText: altText,
          resolved: mediaById.get(mediaId),
        }),
      shared: [],
    });
  });
};

const hasTrailingXLinkIssue = (evaluation: ComposerDraftEvaluation): boolean =>
  evaluation.platformValidations.some((entry) =>
    entry.issues.some((issue) => issue.code === "trailing_part_x_link"),
  );

const firstComposerBlockerReason = (
  draft: ComposerDraft,
  evaluation: ComposerDraftEvaluation,
  xLinkPostsBlockedOnCloud: boolean,
): string | null => {
  if (draft.platforms.length === 0) {
    return "Pick an account to post to.";
  }

  if (evaluation.isEmpty) {
    return "Write something or attach a file.";
  }

  if (evaluation.xPlanBlocked) {
    return "The Free plan doesn't include X posts.";
  }

  if (evaluation.xLinkBlocked && !hasTrailingXLinkIssue(evaluation)) {
    return xLinkPostsBlockedOnCloud ? "Remove the links for X." : "Confirm the link for X.";
  }

  for (const entry of evaluation.platformValidations) {
    const firstIssue = entry.issues[0];
    if (firstIssue !== undefined) {
      return `${socialPlatformMeta[entry.platform].label}: ${firstIssue.message}`;
    }
  }

  return null;
};

const tightestTextLimit = (
  platforms: readonly SocialPlatform[],
): {
  readonly maximum: number;
  readonly platform: SocialPlatform;
  readonly unit: Parameters<typeof measureText>[1];
} | null => {
  let tightest: {
    readonly maximum: number;
    readonly platform: SocialPlatform;
    readonly unit: Parameters<typeof measureText>[1];
  } | null = null;

  for (const platform of platforms) {
    const primaryLimit = platformRules[platform].textLimits[0];
    if (primaryLimit === undefined) {
      continue;
    }

    if (tightest === null || primaryLimit.maximum < tightest.maximum) {
      tightest = {
        maximum: primaryLimit.maximum,
        platform,
        unit: primaryLimit.unit,
      };
    }
  }

  return tightest;
};

interface CharacterCount {
  readonly hint: string;
  readonly hintTone: "danger" | "neutral";
}

/** A field's character count, red once the text is over the limit. */
const characterCount = (
  text: string,
  limit: { readonly maximum: number; readonly unit: Parameters<typeof measureText>[1] },
  platform?: SocialPlatform,
): CharacterCount => {
  const length = measureText(text, limit.unit);
  const count = `${String(length)} / ${String(limit.maximum)}`;

  return {
    hint: platform === undefined ? count : `${count} (${socialPlatformMeta[platform].label})`,
    hintTone: length > limit.maximum ? "danger" : "neutral",
  };
};

const platformSupportsFirstComment = (
  platform: SocialPlatform,
  youtubeFirstCommentEnabled: boolean,
): boolean =>
  platform === "linkedin" ||
  platform === "instagram" ||
  platform === "facebook" ||
  (youtubeFirstCommentEnabled && platform === "youtube");

const filterVisibleFirstCommentDraft = (
  draft: ComposerDraft,
  youtubeFirstCommentEnabled: boolean,
) => {
  if (youtubeFirstCommentEnabled) {
    return {
      firstComment: draft.firstComment,
      platforms: draft.platforms,
      targetFirstComments: draft.targetFirstComments,
      targetIdByKey: draft.targetIdByKey,
    };
  }

  const youtubeSelected = draft.platforms.includes("youtube");
  const platforms = youtubeSelected
    ? draft.platforms.filter((platform) => platform !== "youtube")
    : draft.platforms;
  const targetFirstComments = draft.targetFirstComments?.filter(
    (entry) => entry.platform !== "youtube",
  );
  const targetIdByKey =
    draft.targetIdByKey === undefined
      ? undefined
      : Record.filter(
          draft.targetIdByKey,
          (_value, key) => !key.startsWith("youtube:") && key !== "youtube",
        );
  const remainingSupportsFirstComment = platforms.some((platform) =>
    platformSupportsFirstComment(platform, false),
  );

  return {
    firstComment: youtubeSelected && !remainingSupportsFirstComment ? "" : draft.firstComment,
    platforms,
    targetFirstComments,
    targetIdByKey,
  };
};

const resolveFirstCommentViewState = (input: {
  readonly activePreviewPlatform: SocialPlatform | null;
  readonly connections: readonly SampleConnection[];
  readonly draft: ComposerDraft;
  readonly youtubeFirstCommentEnabled: boolean;
}) => {
  const youtubeSelected = input.draft.platforms.includes("youtube");
  const supportsFirstComment = input.draft.platforms.some((platform) =>
    platformSupportsFirstComment(platform, input.youtubeFirstCommentEnabled),
  );
  const visible = filterVisibleFirstCommentDraft(input.draft, input.youtubeFirstCommentEnabled);
  const firstCommentLines = formatFirstCommentLines({
    connections: input.connections,
    firstComment: visible.firstComment,
    platforms: visible.platforms,
    targetFirstComments: visible.targetFirstComments,
    targetIdByKey: visible.targetIdByKey,
  });
  const hasBlankInputWithVisibleTargets =
    visible.firstComment.trim().length === 0 && firstCommentLines.length > 0;
  const hasPerTargetFirstComments =
    hasDistinctOrSubsetTargetComments({
      platforms: visible.platforms,
      targetFirstComments: visible.targetFirstComments,
      targetIdByKey: visible.targetIdByKey,
    }) ||
    hasBlankInputWithVisibleTargets ||
    (!supportsFirstComment && firstCommentLines.length > 0);
  const previewEligible =
    input.activePreviewPlatform !== null &&
    !(input.activePreviewPlatform === "youtube" && !input.youtubeFirstCommentEnabled) &&
    (hasPerTargetFirstComments ||
      platformSupportsFirstComment(input.activePreviewPlatform, input.youtubeFirstCommentEnabled));

  return {
    firstCommentLines,
    hasPerTargetFirstComments,
    previewShowsFirstComment: firstCommentLines.length > 0 && previewEligible,
    showYouTubeFirstCommentNote:
      supportsFirstComment && youtubeSelected && !input.youtubeFirstCommentEnabled,
    supportsFirstComment,
  };
};

type FirstCommentViewState = ReturnType<typeof resolveFirstCommentViewState>;

const buildTikTokValidationTargetOptions = (draft: ComposerDraft) => {
  const tiktokOpts = draft.tiktokOptions;
  const privacyLevel =
    tiktokOpts?.privacyLevel !== undefined && tiktokOpts.privacyLevel !== ""
      ? tiktokOpts.privacyLevel
      : undefined;

  return {
    ...(tiktokOpts?.brandContent !== undefined ? { brandContent: tiktokOpts.brandContent } : {}),
    ...(tiktokOpts?.brandOrganic !== undefined ? { brandOrganic: tiktokOpts.brandOrganic } : {}),
    ...(tiktokOpts?.commercialContent !== undefined
      ? { commercialContent: tiktokOpts.commercialContent }
      : {}),
    deliveryMode: draft.tiktokMode,
    ...(tiktokOpts?.photoTitle !== undefined && draft.tiktokMode === "directPost"
      ? { photoTitle: tiktokOpts.photoTitle }
      : {}),
    platform: "tiktok" as const,
    ...(privacyLevel !== undefined ? { privacyLevel } : {}),
  };
};

const buildYouTubeValidationTargetOptions = (draft: ComposerDraft) => ({
  ...(draft.youtubeOptions?.madeForKids !== undefined
    ? { madeForKids: draft.youtubeOptions.madeForKids }
    : {}),
  platform: "youtube" as const,
  ...(draft.youtubeOptions?.privacy !== undefined ? { privacy: draft.youtubeOptions.privacy } : {}),
  ...(draft.title.trim().length > 0 ? { title: draft.title.trim() } : {}),
});

const buildDraftValidationTargetOptions = (
  draft: ComposerDraft,
  platform: SocialPlatform,
): Parameters<typeof validatePostPart>[3] => {
  if (platform === "instagram") {
    return {
      format: draft.instagramFormat === "story" ? "story" : "feed",
      platform: "instagram",
    };
  }

  if (platform === "tiktok") {
    return buildTikTokValidationTargetOptions(draft);
  }

  if (platform === "youtube") {
    return buildYouTubeValidationTargetOptions(draft);
  }

  return draft.loadedSettings !== undefined
    ? firstLoadedOptions(platform, draft.loadedSettings)
    : undefined;
};

const findSelectedVideoDurationMs = (
  selectedMedia: readonly SampleMediaAsset[],
): number | undefined => {
  const video = selectedMedia.find(
    (asset) => asset.contentType === "video/mp4" || asset.contentType === "video/quicktime",
  );
  if (video === undefined) {
    return undefined;
  }

  if (video.durationMs !== undefined) {
    return video.durationMs;
  }

  return video.durationLabel !== null ? parseDurationLabelMs(video.durationLabel) : undefined;
};

const evaluateMissingTikTokCreatorInfoIssue = (
  context?: ComposerEvaluationContext,
): { readonly code: string; readonly message: string } | null => {
  if (context?.isLiveMode !== true) {
    return null;
  }

  const status = context.tiktokCreatorInfoStatus ?? "idle";
  if (status === "loading" || status === "idle") {
    return {
      code: "tiktok_creator_info_loading",
      message: "Loading TikTok creator posting settings. Wait before scheduling Direct Post.",
    };
  }

  return {
    code: "tiktok_creator_info_unavailable",
    message:
      context.tiktokCreatorInfoError ??
      "Unable to load TikTok creator posting settings. Reconnect or retry before scheduling Direct Post.",
  };
};

/** What the creator's own TikTok account doesn't allow right now. */
const evaluateTikTokCreatorLimits = (
  creatorInfo: TikTokCreatorInfo,
  post: {
    readonly privacyLevel: string | undefined;
    readonly selectedMedia: readonly SampleMediaAsset[];
  },
): readonly { readonly code: string; readonly message: string }[] => {
  const issues: { readonly code: string; readonly message: string }[] = [];
  if (!creatorInfo.canPost) {
    issues.push({
      code: "tiktok_creator_cannot_post",
      message:
        creatorInfo.cannotPostReason ??
        "This TikTok account can't post more right now. Try again later.",
    });
  }

  if (
    post.privacyLevel !== undefined &&
    Array.isReadonlyArrayNonEmpty(creatorInfo.privacyLevelOptions) &&
    !creatorInfo.privacyLevelOptions.includes(post.privacyLevel)
  ) {
    issues.push({
      code: "tiktok_privacy_not_allowed",
      message: `Selected TikTok audience "${post.privacyLevel}" is not allowed for this creator account.`,
    });
  }

  const maxSec = creatorInfo.maxVideoPostDurationSec;
  const durationMs =
    maxSec !== null && maxSec > 0 ? findSelectedVideoDurationMs(post.selectedMedia) : undefined;
  if (maxSec !== null && durationMs !== undefined && durationMs > maxSec * 1000) {
    issues.push({
      code: "tiktok_video_exceeds_creator_duration",
      message: `Attached video (${String(Math.ceil(durationMs / 1000))}s) exceeds this TikTok creator's maximum duration of ${String(maxSec)}s.`,
    });
  }

  return issues;
};

const evaluateTikTokPhotoTitle = (
  photoTitle: string | undefined,
  selectedMedia: readonly SampleMediaAsset[],
): readonly { readonly code: string; readonly message: string }[] =>
  (photoTitle ?? "").trim().length > 0 && hasVideoAsset(selectedMedia)
    ? [
        {
          code: "tiktok_option_needs_photos",
          message: "TikTok photoTitle works on a photo post only.",
        },
      ]
    : [];

const evaluateTikTokDirectPostIssues = (
  draft: ComposerDraft,
  targetOptions: Parameters<typeof validatePostPart>[3],
  selectedMedia: readonly SampleMediaAsset[],
  creatorInfo?: TikTokCreatorInfo | null,
  context?: ComposerEvaluationContext,
): readonly { readonly code: string; readonly message: string }[] => {
  if (targetOptions?.platform !== "tiktok") {
    return [];
  }

  const disclosureIssues = validateTikTokDisclosures(targetOptions);
  if (draft.tiktokMode !== "directPost") {
    return disclosureIssues;
  }

  const issues = [
    ...disclosureIssues,
    ...evaluateTikTokPhotoTitle(targetOptions.photoTitle, selectedMedia),
  ];
  if (creatorInfo === undefined || creatorInfo === null) {
    const missingIssue = evaluateMissingTikTokCreatorInfoIssue(context);

    return missingIssue === null ? issues : [...issues, missingIssue];
  }

  return [
    ...issues,
    ...evaluateTikTokCreatorLimits(creatorInfo, {
      privacyLevel: targetOptions.privacyLevel,
      selectedMedia,
    }),
  ];
};

const ALL_TIKTOK_PRIVACY_OPTIONS = [
  "PUBLIC_TO_EVERYONE",
  "MUTUAL_FOLLOW_FRIENDS",
  "FOLLOWER_OF_CREATOR",
  "SELF_ONLY",
] as const;

const TIKTOK_PRIVACY_LABELS: Readonly<Record<string, string>> = {
  FOLLOWER_OF_CREATOR: "Followers only",
  MUTUAL_FOLLOW_FRIENDS: "Friends (mutual followers)",
  PUBLIC_TO_EVERYONE: "Public to everyone",
  SELF_ONLY: "Only me (Private)",
};

const parseTikTokPrivacyChoice = (
  value: string,
): "" | "FOLLOWER_OF_CREATOR" | "MUTUAL_FOLLOW_FRIENDS" | "PUBLIC_TO_EVERYONE" | "SELF_ONLY" =>
  value === "PUBLIC_TO_EVERYONE" ||
  value === "MUTUAL_FOLLOW_FRIENDS" ||
  value === "FOLLOWER_OF_CREATOR" ||
  value === "SELF_ONLY"
    ? value
    : "";

const tikTokLabelNotice = ({
  isBrandedContent,
  isYourBrand,
}: ReturnType<typeof tikTokDisclosureOf>): string => {
  if (isBrandedContent) {
    return "Your photo/video will be labeled as 'Paid partnership'.";
  }

  return isYourBrand
    ? "Your photo/video will be labeled as 'Promotional content'."
    : TIKTOK_DISCLOSURE_INCOMPLETE;
};

const renderTikTokPrivacySelect = <M>(
  h: Html.H<M>,
  input: {
    readonly allowedOptions: readonly string[];
    readonly brandContentOn: boolean;
    readonly onUpdateTikTok: (options: ComposerTikTokOptions) => M;
    readonly tiktokOptions: ComposerTikTokOptions;
  },
) =>
  pealSelect(h, {
    ...(input.brandContentOn
      ? { hint: TIKTOK_BRANDED_CANNOT_BE_PRIVATE, title: TIKTOK_BRANDED_CANNOT_BE_PRIVATE }
      : {}),
    id: "composer-tiktok-privacy",
    label: "TikTok audience (required)",
    onChange: (value) =>
      input.onUpdateTikTok({
        ...input.tiktokOptions,
        privacyLevel: parseTikTokPrivacyChoice(value),
      }),
    options: [
      { label: "Select an audience", value: "" },
      ...input.allowedOptions.map((option) => {
        const disabled = option === "SELF_ONLY" && input.brandContentOn;

        return {
          disabled,
          label: disabled
            ? "Only me (unavailable for branded content)"
            : (TIKTOK_PRIVACY_LABELS[option] ?? option),
          ...(disabled ? { title: TIKTOK_BRANDED_CANNOT_BE_PRIVATE } : {}),
          value: option,
        };
      }),
    ],
    value: input.tiktokOptions.privacyLevel ?? "",
  });

const renderTikTokInteractionSwitches = <M>(
  h: Html.H<M>,
  input: {
    readonly creatorInfo: TikTokCreatorInfo | null;
    /** TikTok has no Duet or Stitch for photos, and its rules forbid offering them. */
    readonly isPhotoPost: boolean;
    /** What the creator turned off in TikTok isn't known yet, so nothing can be turned on. */
    readonly isWaitingForTikTok: boolean;
    readonly onUpdateTikTok: (options: ComposerTikTokOptions) => M;
    readonly tiktokOptions: ComposerTikTokOptions;
  },
) => {
  const commentDisabled = input.creatorInfo?.commentDisabled === true;
  const duetDisabled = input.creatorInfo?.duetDisabled === true;
  const stitchDisabled = input.creatorInfo?.stitchDisabled === true;

  return h.div.class("space-y-1.5").children(
    h.span
      .class("block txt-compact-small-plus text-ui-fg-base")
      .children("Allow viewers to (off by default)"),
    h.div.class("flex flex-wrap gap-3").children(
      pealSwitch(h, {
        checked: !commentDisabled && input.tiktokOptions.allowComment === true,
        disabled: commentDisabled || input.isWaitingForTikTok,
        label: commentDisabled ? "Comment (disabled in TikTok)" : "Comment",
        name: "tiktok-allow-comment",
        onToggle: (checked) =>
          input.onUpdateTikTok({ ...input.tiktokOptions, allowComment: checked }),
      }),
      !input.isPhotoPost &&
        pealSwitch(h, {
          checked: !duetDisabled && input.tiktokOptions.allowDuet === true,
          disabled: duetDisabled || input.isWaitingForTikTok,
          label: duetDisabled ? "Duet (disabled in TikTok)" : "Duet",
          name: "tiktok-allow-duet",
          onToggle: (checked) =>
            input.onUpdateTikTok({ ...input.tiktokOptions, allowDuet: checked }),
        }),
      !input.isPhotoPost &&
        pealSwitch(h, {
          checked: !stitchDisabled && input.tiktokOptions.allowStitch === true,
          disabled: stitchDisabled || input.isWaitingForTikTok,
          label: stitchDisabled ? "Stitch (disabled in TikTok)" : "Stitch",
          name: "tiktok-allow-stitch",
          onToggle: (checked) =>
            input.onUpdateTikTok({ ...input.tiktokOptions, allowStitch: checked }),
        }),
    ),
  );
};

const renderTikTokBrandChoices = <M>(
  h: Html.H<M>,
  input: {
    readonly onUpdateTikTok: (options: ComposerTikTokOptions) => M;
    readonly tiktokOptions: ComposerTikTokOptions;
  },
) => {
  const disclosure = tikTokDisclosureOf(input.tiktokOptions);
  const { isBrandedContent, isYourBrand } = disclosure;
  // A saved post can hold both. Its switch stays on so that the person can turn it off.
  const isPrivatePost = input.tiktokOptions.privacyLevel === "SELF_ONLY" && !isBrandedContent;

  return h.div.class("space-y-2 pl-2").children(
    pealSwitch(h, {
      checked: isYourBrand,
      description: "You are promoting yourself or your own business.",
      label: "Your brand",
      name: "tiktok-brand-organic",
      onToggle: (checked) =>
        input.onUpdateTikTok({ ...input.tiktokOptions, brandOrganic: checked }),
    }),
    pealSwitch(h, {
      checked: isBrandedContent,
      description: isPrivatePost
        ? `${TIKTOK_BRANDED_CANNOT_BE_PRIVATE} Pick another audience first.`
        : "You are promoting another brand or a third party.",
      disabled: isPrivatePost,
      label: "Branded content",
      name: "tiktok-brand-content",
      onToggle: (checked) =>
        input.onUpdateTikTok({ ...input.tiktokOptions, brandContent: checked }),
    }),
    h.p
      .class(
        isBrandedContent || isYourBrand
          ? "txt-compact-xsmall-plus text-ui-fg-base"
          : "txt-compact-xsmall text-ui-tag-orange-text",
      )
      .children(tikTokLabelNotice(disclosure)),
  );
};

const renderTikTokCommercialDisclosure = <M>(
  h: Html.H<M>,
  input: {
    readonly onUpdateTikTok: (options: ComposerTikTokOptions) => M;
    readonly tiktokOptions: ComposerTikTokOptions;
  },
) => {
  const { isDisclosed } = tikTokDisclosureOf(input.tiktokOptions);

  return h.div.class("space-y-2 border-t border-ui-border-base pt-3").children(
    pealSwitch(h, {
      checked: isDisclosed,
      description: "This post promotes yourself, a brand, a product, or a service.",
      label: "Disclose commercial content",
      name: "tiktok-commercial-content",
      onToggle: (checked) =>
        input.onUpdateTikTok({
          ...input.tiktokOptions,
          ...(checked ? {} : { brandContent: false, brandOrganic: false }),
          commercialContent: checked,
        }),
    }),
    isDisclosed && renderTikTokBrandChoices(h, input),
  );
};

/** TikTok shows a video's text as its title. A photo post has a title of its own above the text. */
const renderTikTokTitle = <M>(
  h: Html.H<M>,
  input: {
    readonly isPhotoPost: boolean;
    readonly onUpdateTikTok: (options: ComposerTikTokOptions) => M;
    readonly tiktokOptions: ComposerTikTokOptions;
  },
) => {
  const photoTitle = input.tiktokOptions.photoTitle ?? "";
  // A title left over from photos stays on screen, or nobody could remove it.
  if (!input.isPhotoPost && photoTitle.length === 0) {
    return h.p
      .class("txt-compact-xsmall text-ui-fg-subtle")
      .children("TikTok shows your post copy as the title of the video.");
  }

  return pealInput(h, {
    hint: `${String(photoTitle.length)} / ${String(maxTikTokPhotoTitleLength)}, shown above your post copy`,
    id: "composer-tiktok-photo-title",
    label: "TikTok title",
    onInput: (value) => input.onUpdateTikTok({ ...input.tiktokOptions, photoTitle: value }),
    value: photoTitle,
  });
};

const renderTikTokCreatorStatusCallout = <M>(
  h: Html.H<M>,
  input: {
    readonly creatorInfo: TikTokCreatorInfo | null;
    readonly creatorInfoError?: string | null;
    readonly creatorInfoStatus?: TikTokCreatorInfoStatus;
    readonly isLiveMode?: boolean;
    readonly onRetry?: M;
  },
) => {
  if (input.creatorInfo !== null) {
    if (!input.creatorInfo.canPost) {
      return pealCallout(h, {
        body:
          input.creatorInfo.cannotPostReason ??
          "This TikTok account can't post more right now. Try again later.",
        title: "TikTok posting limit reached",
        tone: "danger",
      });
    }

    return null;
  }

  if (input.isLiveMode !== true) {
    return null;
  }

  if (input.creatorInfoStatus === "error") {
    return h.div.class("space-y-2").children(
      pealCallout(h, {
        body:
          input.creatorInfoError ??
          "Could not query TikTok creator settings. Reconnect TikTok or retry before Direct Posting.",
        title: "TikTok creator settings unavailable",
        tone: "danger",
      }),
      input.onRetry !== undefined &&
        pealButton(h, {
          children: ["Retry loading TikTok settings"],
          onPress: input.onRetry,
          size: "sm",
          variant: "secondary",
        }),
    );
  }

  return pealCallout(h, {
    body: "Loading allowed audiences, duration limits, and interaction settings from TikTok…",
    title: "Loading TikTok creator settings",
    tone: "info",
  });
};

const renderTikTokDirectPostPanel = <M>(
  h: Html.H<M>,
  input: {
    /** The account the post goes to, not just the first one connected. */
    readonly accountId: string | undefined;
    readonly connections: readonly SampleConnection[];
    readonly creatorInfo: TikTokCreatorInfo | null;
    readonly creatorInfoError?: string | null;
    readonly creatorInfoStatus?: TikTokCreatorInfoStatus;
    readonly isLiveMode?: boolean;
    readonly isPhotoPost: boolean;
    readonly onRetryCreatorInfo?: M;
    readonly onUpdateTikTok: (options: ComposerTikTokOptions) => M;
    readonly tiktokOptions: ComposerTikTokOptions;
  },
) => {
  const {
    connections,
    creatorInfo,
    creatorInfoError,
    creatorInfoStatus,
    isLiveMode,
    onRetryCreatorInfo,
    onUpdateTikTok,
    tiktokOptions,
  } = input;
  const tiktokConn = connections.find((connection) => connection.id === input.accountId);
  const creatorLabel =
    creatorInfo?.creatorNickname ??
    creatorInfo?.creatorUsername ??
    tiktokConn?.name ??
    tiktokConn?.handle ??
    "TikTok creator";
  let allowedOptions: readonly string[] = ALL_TIKTOK_PRIVACY_OPTIONS;
  if (creatorInfo !== null) {
    allowedOptions = creatorInfo.privacyLevelOptions;
  } else if (isLiveMode === true) {
    allowedOptions = [];
  }
  const maxDurationSec = creatorInfo?.maxVideoPostDurationSec ?? null;

  return h.div
    .class(
      "space-y-4 rounded-lg border border-ui-border-base bg-ui-bg-subtle p-4 txt-compact-xsmall",
    )
    .children(
      h.div
        .class("flex flex-wrap items-center justify-between gap-2")
        .children(
          h.p
            .class("txt-compact-small-plus text-ui-fg-base")
            .children(`Posting to TikTok as ${creatorLabel}`),
          maxDurationSec !== null &&
            h.span
              .class("txt-compact-xsmall tabular-nums text-ui-fg-muted")
              .children(`Max video duration: ${String(maxDurationSec)}s`),
        ),
      renderTikTokCreatorStatusCallout(h, {
        creatorInfo,
        ...(creatorInfoError !== undefined ? { creatorInfoError } : {}),
        ...(creatorInfoStatus !== undefined ? { creatorInfoStatus } : {}),
        ...(isLiveMode !== undefined ? { isLiveMode } : {}),
        ...(onRetryCreatorInfo !== undefined ? { onRetry: onRetryCreatorInfo } : {}),
      }),
      renderTikTokTitle(h, { isPhotoPost: input.isPhotoPost, onUpdateTikTok, tiktokOptions }),
      renderTikTokPrivacySelect(h, {
        allowedOptions,
        brandContentOn: tiktokOptions.brandContent === true,
        onUpdateTikTok,
        tiktokOptions,
      }),
      renderTikTokInteractionSwitches(h, {
        creatorInfo,
        isPhotoPost: input.isPhotoPost,
        isWaitingForTikTok: isLiveMode === true && creatorInfo === null,
        onUpdateTikTok,
        tiktokOptions,
      }),
      renderTikTokCommercialDisclosure(h, { onUpdateTikTok, tiktokOptions }),
      h.p
        .class("txt-compact-xsmall text-ui-fg-subtle")
        .children(
          "After posting, it may take a few minutes for TikTok to process your content before it appears on your profile.",
        ),
    );
};

export const evaluateComposerDraft = (
  draft: ComposerDraft,
  mediaAssets: readonly SampleMediaAsset[],
  xLinkPostsBlockedOnCloud = true,
  connections?: readonly SampleConnection[],
  youtubeFirstCommentEnabled = false,
  xPostsUnavailableOnPlan = false,
  tiktokCreatorInfo?: TikTokCreatorInfo | null,
  context?: ComposerEvaluationContext,
) => {
  const selectedMedia = resolveSelectedMedia(draft.mediaIds, mediaAssets);
  const selectedMediaInputs = toMediaValidationInputs(selectedMedia, draft.altTextByMediaId);
  const hasSelectedVideo = hasVideoAsset(selectedMedia);
  const xSelected = draft.platforms.includes("x");
  const xSummary = xSelected ? platformSummaryOf(draft, "x", connections) : null;
  // False when every targeted X account has its own version: the X fields would change nothing.
  const xUsesComposer = xSummary?.usesSharedContent === true;
  const xEffectiveText = sharedTextForPlatform(draft, "x");
  const xEffectiveFollowUp = sharedFollowUpForPlatform(draft, "x");
  const xMainLinks = xUsesComposer ? xLinksIn(xEffectiveText) : [];
  const xReplyLinks = xUsesComposer ? xLinksIn(xEffectiveFollowUp) : [];
  // On Peal Cloud these are reported per part instead, because the composer cannot remove them.
  const xReadOnlyParts = xLinkPostsBlockedOnCloud
    ? []
    : [
        ...(xUsesComposer ? sharedTrailingPartsForPlatform(draft, "x") : []),
        ...(xSummary?.ownVersions.flatMap((own) => own.parts) ?? []),
      ];
  const xReadOnlyLinks = xReadOnlyParts.flatMap((part) => xLinksIn(part.text));
  const xMainHasLink = xMainLinks.length > 0;
  const xDetectedLinks = [...xMainLinks, ...xReplyLinks, ...xReadOnlyLinks];
  const xHasLink = Array.isReadonlyArrayNonEmpty(xDetectedLinks);
  const xPlanBlocked = xSelected && xPostsUnavailableOnPlan;
  // Removing the link can't unblock a plan without X posts, so only the plan notice is shown.
  const xLinkBlocked =
    !xPlanBlocked && xHasLink && (xLinkPostsBlockedOnCloud || !draft.xLinkCapConfirmed);
  const connectedPlatforms =
    connections !== undefined ? new Set(connections.map((item) => item.platform)) : null;
  const trimmedFirstComment = draft.firstComment.trim();

  const platformValidations = draft.platforms.map((platform) => {
    const rules = platformRules[platform];
    const primaryLimit = rules.textLimits[0];
    const maximum = primaryLimit?.maximum ?? 3000;
    const targetOptions = buildDraftValidationTargetOptions(draft, platform);
    const variants = buildPlatformValidationVariants({
      connections,
      draft,
      hasSelectedVideo,
      mediaAssets,
      platform,
      selectedMediaInputs,
    });
    const variantResults = variants.map((variant) =>
      validatePlatformVariant({
        draft,
        instagramFormat: draft.instagramFormat,
        isThreadPlatform: rules.followUps?.kind === "thread",
        platform,
        primaryLimit,
        targetOptions,
        variant,
        xLinkPostsBlockedOnCloud,
      }),
    );
    const length = variantResults.reduce((maxLen, item) => Math.max(maxLen, item.length), 0);
    const allIssues: { readonly code: string; readonly message: string }[] = [
      ...variantResults.flatMap((item) => item.issues.map(plainIssue)),
      ...evaluateTikTokDirectPostIssues(
        draft,
        targetOptions,
        selectedMedia,
        tiktokCreatorInfo,
        context,
      ).map(plainIssue),
    ];

    if (platform === "x" && xPlanBlocked) {
      allIssues.push({
        code: "x_not_on_plan",
        message: "The Free plan doesn't include X posts.",
      });
    }

    if (connectedPlatforms !== null && !connectedPlatforms.has(platform)) {
      allIssues.push({
        code: "platform_not_connected",
        message:
          context?.connectionsLoaded === false
            ? "Your accounts haven't loaded."
            : `Connect a ${socialPlatformMeta[platform].label} account in Settings → Connections before scheduling.`,
      });
    }

    if (
      platformSupportsFirstComment(platform, youtubeFirstCommentEnabled) &&
      trimmedFirstComment.length > 0 &&
      primaryLimit !== undefined
    ) {
      const commentLimit = Math.min(primaryLimit.maximum, 2200);
      const commentLen = measureText(trimmedFirstComment, primaryLimit.unit);
      if (commentLen > commentLimit) {
        allIssues.push({
          code: "first_comment_too_long",
          message: `First comment exceeds ${socialPlatformMeta[platform].label} limit (${String(commentLen)} / ${String(commentLimit)}).`,
        });
      }
    }

    return {
      // Every network refuses a post with nothing in it.
      isEmpty: variants.some(({ hasMedia, text }) => !hasMedia && text.trim().length === 0),
      issues: deduplicateIssues(allIssues),
      length,
      maximum,
      platform,
      unit: primaryLimit?.unit ?? "codePoints",
    };
  });

  const isEmpty = platformValidations.some((entry) => entry.isEmpty);

  const hasBlockingIssues =
    draft.platforms.length === 0 ||
    isEmpty ||
    xLinkBlocked ||
    platformValidations.some((entry) => entry.issues.length > 0);

  return {
    hasBlockingIssues,
    isEmpty,
    platformValidations,
    selectedMedia,
    xHasLink,
    xLinkBlocked,
    xMainHasLink,
    xPlanBlocked,
    xSelected,
    xUsesComposer,
  };
};

type ComposerDraftEvaluation = ReturnType<typeof evaluateComposerDraft>;

export const evaluateComposerFromOptions = <M>(
  options: ComposerViewOptions<M>,
): ComposerDraftEvaluation =>
  evaluateComposerDraft(
    options.draft,
    options.mediaAssets,
    options.xLinkPostsBlockedOnCloud,
    options.connections,
    options.youtubeFirstCommentEnabled,
    options.xPostsUnavailableOnPlan,
    options.tiktokCreatorInfo,
    {
      connectionsLoaded: (options.connectionsNotice ?? null) === null,
      ...(options.isLiveMode !== undefined ? { isLiveMode: options.isLiveMode } : {}),
      ...(options.tiktokCreatorInfoError !== undefined
        ? { tiktokCreatorInfoError: options.tiktokCreatorInfoError }
        : {}),
      ...(options.tiktokCreatorInfoStatus !== undefined
        ? { tiktokCreatorInfoStatus: options.tiktokCreatorInfoStatus }
        : {}),
    },
  );

const renderFooterScheduleGroup = <M>(
  h: Html.H<M>,
  options: ComposerViewOptions<M>,
  {
    scheduleError,
    scheduleInputValue,
  }: { readonly scheduleError: string | null; readonly scheduleInputValue: string },
) =>
  h.div.class("flex flex-wrap items-start gap-2").children(
    h.div.class("flex w-full min-w-0 items-start gap-2 sm:w-auto sm:flex-initial").children(
      pealInput(h, {
        className: "min-w-44 flex-1 sm:w-52 sm:flex-initial",
        error: scheduleError,
        hideLabel: true,
        id: "composer-schedule-at",
        label: `Schedule time (${options.timeZone})`,
        onInput: options.onChangeScheduledAt,
        type: "datetime-local",
        value: scheduleInputValue,
      }),
      h.span
        .attr("title", options.timeZone)
        .class(
          "flex h-8 min-w-0 items-center txt-compact-xsmall text-ui-fg-muted sm:max-w-40 pointer-coarse:h-11",
        )
        .children(h.span.class("truncate").children(options.timeZone)),
    ),
    options.onPickNextQueueSlot !== undefined &&
      pealButton(h, {
        children: ["Next queue slot"],
        className: "sm:mt-0.5 pointer-coarse:mt-0",
        key: "composer-next-queue-slot",
        onPress: options.onPickNextQueueSlot,
        size: "sm",
        variant: "secondary",
      }),
  );

/** Why the buttons are off, for someone who hovers over them. TikTok asks for its own sentence. */
const blockedButtonHint = (
  evaluation: ComposerDraftEvaluation,
  blockerReason: string | null,
): string | undefined =>
  evaluation.platformValidations.some(({ issues }) =>
    issues.some(({ code }) => code === "tiktok_commercial_disclosure_incomplete"),
  )
    ? TIKTOK_DISCLOSURE_INCOMPLETE
    : (blockerReason ?? undefined);

/** A disabled button ignores the pointer, so what is around it carries the hint. */
const withBlockedHint = <M>(
  h: Html.H<M>,
  {
    button,
    hint,
  }: { readonly button: ReturnType<typeof pealButton<M>>; readonly hint: string | undefined },
) =>
  h.span
    .attr("title", hint)
    .class(cx("inline-flex", hint !== undefined && "cursor-not-allowed"))
    .children(button);

const blockerDescribedByAttr = (
  disabled: boolean,
  reasonId: string | null,
): { readonly ariaDescribedBy?: string } =>
  disabled && reasonId !== null ? { ariaDescribedBy: reasonId } : {};

const renderFooterActionButtons = <M>(
  h: Html.H<M>,
  options: ComposerViewOptions<M>,
  state: {
    readonly blockedHint: string | undefined;
    readonly blockerReason: string | null;
    readonly hasBlockingIssues: boolean;
    readonly isSaving: boolean;
    readonly scheduleBlocked: boolean;
  },
) => {
  const { blockedHint, blockerReason, hasBlockingIssues, isSaving, scheduleBlocked } = state;
  const reviewDisabled = isSaving || hasBlockingIssues;
  const scheduleDisabled = reviewDisabled || scheduleBlocked;
  const hasBlockerHint = blockerReason !== null;
  const blockerId = hasBlockerHint ? "composer-blocker-reason" : null;

  return h.div.class("flex min-w-0 flex-col gap-1.5 lg:items-end").children(
    h.div
      .class("flex w-full flex-wrap items-center justify-end gap-1.5 sm:w-auto sm:gap-2")
      .children(
        pealButton(h, {
          children: ["Save draft"],
          disabled: isSaving || options.draft.platforms.length === 0,
          focusableWhenDisabled: true,
          onPress: options.onSaveDraft,
          size: "sm",
          variant: "secondary",
        }),
        withBlockedHint(h, {
          button: pealButton(h, {
            ...blockerDescribedByAttr(reviewDisabled, blockerId),
            children: ["Send for review"],
            disabled: reviewDisabled,
            focusableWhenDisabled: true,
            onPress: options.onSubmitForReview,
            size: "sm",
            variant: "secondary",
          }),
          hint: blockedHint,
        }),
        withBlockedHint(h, {
          button: pealButton(h, {
            ...blockerDescribedByAttr(
              scheduleDisabled,
              blockerId ?? (scheduleBlocked ? "composer-schedule-at-error" : null),
            ),
            children: [isSaving ? "Saving…" : "Schedule"],
            disabled: scheduleDisabled,
            focusableWhenDisabled: true,
            onPress: options.onSchedulePost,
            size: "sm",
            variant: "primary",
          }),
          hint: blockedHint,
        }),
      ),
    hasBlockerHint &&
      h.p
        .attr("id", "composer-blocker-reason")
        .class("w-full truncate text-left txt-compact-xsmall text-ui-tag-orange-text sm:text-right")
        .children(blockerReason),
  );
};

/**
 * Sticky Composer footer bar keeping scheduling & submit actions always above the fold. On a phone
 * held sideways it scrolls with the post instead, so the editor keeps the height.
 */
export const composerStickyFooter = <M>(
  h: Html.H<M>,
  options: ComposerViewOptions<M>,
  precomputed?: ComposerDraftEvaluation,
) => {
  const { draft } = options;
  const evaluation = precomputed ?? evaluateComposerFromOptions(options);
  const { hasBlockingIssues } = evaluation;
  const isSaving = options.isSaving === true;
  const scheduleInputValue =
    draft.scheduledAtLocal ?? utcToLocalDateTimeInput(draft.scheduledAt, options.timeZone);
  const scheduleValidation = validateScheduleForPublish({
    scheduledAt: draft.scheduledAt,
    scheduledAtLocal: scheduleInputValue,
    timeZone: options.timeZone,
  });
  const scheduleBlocked = !scheduleValidation.ok;
  const blockerReason = isSaving
    ? null
    : firstComposerBlockerReason(draft, evaluation, options.xLinkPostsBlockedOnCloud);
  const isTikTokDirectPost =
    draft.platforms.includes("tiktok") && draft.tiktokMode === "directPost";

  return h.footer
    .class(
      "sticky bottom-0 z-10 shrink-0 border-t border-ui-border-base bg-ui-bg-base px-6 py-3.5 lg:static max-lg:[@media(max-height:30rem)]:static",
    )
    .children(
      isTikTokDirectPost &&
        tikTokConsent(h, {
          className: "mb-2 txt-compact-xsmall text-ui-fg-subtle sm:text-right",
          isBrandedContent: tikTokDisclosureOf(draft.tiktokOptions).isBrandedContent,
        }),
      h.div.class("flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between").children(
        renderFooterScheduleGroup(h, options, {
          scheduleError: scheduleValidation.ok ? null : scheduleValidation.message,
          scheduleInputValue,
        }),
        renderFooterActionButtons(h, options, {
          blockedHint: isSaving ? undefined : blockedButtonHint(evaluation, blockerReason),
          blockerReason,
          hasBlockingIssues,
          isSaving,
          scheduleBlocked,
        }),
      ),
    );
};

const capitalizeFirst = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

const renderComposerMediaList = <M>(
  h: Html.H<M>,
  _cacheKey: string,
  mediaAssets: readonly SampleMediaAsset[],
  mediaIds: readonly string[],
  visibleCount: number,
  onToggleMedia: (mediaId: string) => M,
  onLoadMoreMedia: M | undefined,
) => {
  const composerMedia = listComposerMedia(mediaIds, mediaAssets);
  const attachedIds = new Set(mediaIds);
  const visible =
    composerMedia.length <= visibleCount
      ? composerMedia
      : [
          ...composerMedia.slice(0, visibleCount),
          ...composerMedia.slice(visibleCount).filter((asset) => attachedIds.has(asset.id)),
        ];
  const hasMore = visible.length < composerMedia.length;

  return h.div.class("divide-y divide-ui-border-base").children(
    visible.map((asset) => {
      const attached = attachedIds.has(asset.id);

      return h.button
        .key(asset.id)
        .attrs({ "aria-pressed": attached ? "true" : "false", type: "button" })
        .class(
          "flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-2.5 text-left txt-compact-small transition-fg hover:bg-ui-bg-base-hover focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ui-border-interactive",
        )
        .on("click", onToggleMedia(asset.id))
        .children(
          h.span
            .class("min-w-0")
            .children(
              h.span
                .class("block truncate txt-compact-small-plus text-ui-fg-base")
                .children(asset.name),
              h.span
                .class("block truncate txt-compact-xsmall text-ui-fg-muted")
                .children(asset.detail),
            ),
          attached
            ? h.span
                .class(
                  "inline-flex shrink-0 items-center gap-1 rounded-md border border-ui-tag-blue-border bg-ui-tag-blue-bg px-2 py-0.5 txt-compact-xsmall-plus text-ui-tag-blue-text",
                )
                .children(pealIcon(h, pealIcons.check, "h-3.5 w-3.5"), "Attached")
            : h.span.class("shrink-0 txt-compact-xsmall-plus text-ui-fg-muted").children("Attach"),
        );
    }),
    hasMore &&
      onLoadMoreMedia !== undefined &&
      h.div.class("px-4 py-3").children(
        pealButton(h, {
          children: [showMoreLabel(visible.length, composerMedia.length)],
          key: "composer-media-show-more",
          onPress: onLoadMoreMedia,
          size: "sm",
          variant: "secondary",
        }),
      ),
  );
};

interface ComposerPreview {
  readonly connection: SampleConnection | undefined;
  readonly followUp: string;
  readonly media: readonly SampleMediaAsset[];
  readonly otherVersions: ReturnType<typeof platformSummaryOf>["ownVersions"];
  readonly platform: SocialPlatform;
  readonly text: string;
  readonly trailingParts: readonly PreservedPostPart[];
}

const activePreviewPlatformOf = <M>(options: ComposerViewOptions<M>): SocialPlatform | null =>
  options.previewPlatform !== null && options.draft.platforms.includes(options.previewPlatform)
    ? options.previewPlatform
    : (options.draft.platforms[0] ?? null);

const ownPreviewContent = (
  parts: readonly PreservedPostPart[],
  mediaAssets: readonly SampleMediaAsset[],
) => ({
  followUp: parts[1]?.text ?? "",
  media: resolveSelectedMedia(parts[0]?.mediaIds ?? [], mediaAssets),
  text: parts[0]?.text ?? "",
  trailingParts: parts.slice(2),
});

const resolvePreview = <M>(
  options: ComposerViewOptions<M>,
  platform: SocialPlatform,
  selectedMedia: readonly SampleMediaAsset[],
): ComposerPreview => {
  const { draft } = options;
  const summary = platformSummaryOf(draft, platform, options.connections);
  const ownVersion = summary.usesSharedContent ? undefined : summary.ownVersions[0];
  const ownParts = ownVersion?.parts;
  // The account whose content is shown, not just the first one connected on the platform.
  const accountId = ownVersion?.accountId ?? summary.sharedAccountIds[0];
  const shared = {
    connection: options.connections.find(
      (connection) => connection.platform === platform && connection.id === accountId,
    ),
    otherVersions: summary.ownVersions.filter((version) => version !== ownVersion),
    platform,
  };

  if (ownParts === undefined) {
    return {
      ...shared,
      followUp: sharedFollowUpForPlatform(draft, platform),
      media: selectedMedia,
      text: sharedTextForPlatform(draft, platform),
      trailingParts: sharedTrailingPartsForPlatform(draft, platform),
    };
  }

  return {
    ...shared,
    ...ownPreviewContent(ownParts, options.mediaAssets),
  };
};

const postCopyCountOf = (draft: ComposerDraft, connections: readonly SampleConnection[]) => {
  const sharedLimit = tightestTextLimit(
    draft.platforms.filter(
      (platform) =>
        platformSummaryOf(draft, platform, connections).usesSharedContent &&
        (platform !== "x" || draft.xOverrideText.trim().length === 0),
    ),
  );
  const postCopyLimit = sharedLimit ?? tightestTextLimit(draft.platforms);

  return postCopyLimit !== null
    ? {
        ...characterCount(draft.text, postCopyLimit, postCopyLimit.platform),
        // No account publishes this text, so its length blocks nothing.
        ...(sharedLimit === null ? { hintTone: "neutral" as const } : {}),
      }
    : undefined;
};

const renderConnectAccountCallout = <M>(h: Html.H<M>, options: ComposerViewOptions<M>) =>
  pealCallout(h, {
    ...(options.onOpenConnections !== undefined
      ? {
          action: [
            pealButton(h, {
              children: ["Add connection"],
              onPress: options.onOpenConnections,
              size: "sm",
              variant: "secondary",
            }),
          ],
        }
      : {}),
    title: "Connect an account to post",
  });

const renderPlatformPicker = <M>(h: Html.H<M>, options: ComposerViewOptions<M>) => {
  const { draft } = options;
  const connectedPlatforms = new Set(options.connections.map((item) => item.platform));
  const pickablePlatforms = allSocialPlatforms.filter(
    (platform) => connectedPlatforms.has(platform) || draft.platforms.includes(platform),
  );

  return h.div.class("space-y-2").children(
    h.span.class("block txt-compact-small-plus text-ui-fg-base").children("Post to"),
    h.div.class("flex flex-wrap gap-1.5").children(
      pickablePlatforms.map((platform) => {
        const selected = draft.platforms.includes(platform);

        return h.button
          .key(platform)
          .attrs({
            "aria-pressed": selected ? "true" : "false",
            type: "button",
          })
          .class(
            cx(
              "inline-flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 txt-compact-small-plus transition-fg focus-visible:outline-hidden focus-visible:shadow-borders-interactive-with-active pointer-coarse:min-h-11",
              selected
                ? "border-ui-border-interactive bg-ui-bg-highlight text-ui-tag-blue-text"
                : "border-ui-border-base bg-ui-bg-subtle text-ui-fg-subtle hover:bg-ui-bg-subtle-hover hover:text-ui-fg-base",
            ),
          )
          .on("click", options.onTogglePlatform(platform))
          .children(pealPlatformIcon(h, platform), socialPlatformMeta[platform].label);
      }),
    ),
    Array.isReadonlyArrayEmpty(options.connections) &&
      (options.connectionsNotice ?? renderConnectAccountCallout(h, options)),
  );
};

const renderXLinkPriceCallout = <M>(
  h: Html.H<M>,
  options: ComposerViewOptions<M>,
  xMainHasLink: boolean,
) =>
  pealCallout(h, {
    ...(xMainHasLink
      ? {
          action: [
            pealButton(h, {
              children: ["Move link to self-reply"],
              onPress: options.onMoveXLinkToReply,
              size: "sm",
              variant: "secondary",
            }),
          ],
        }
      : {}),
    body: xMainHasLink
      ? `About ${formatUsdCents(xApiCostCents.linkPost, { showZeroDecimals: true })}, billed to your X app. A link in the self-reply costs the same but keeps the main post clean.`
      : `The self-reply, or an account's own version, has a link. X bills your app about ${formatUsdCents(xApiCostCents.linkPost, { showZeroDecimals: true })} for it.`,
    key: "composer-x-link-byo",
    title: "X charges for links",
    tone: "warning",
  });

const renderXLinkNotices = <M>(
  h: Html.H<M>,
  options: ComposerViewOptions<M>,
  { xHasLink, xMainHasLink, xPlanBlocked }: ComposerDraftEvaluation,
) => {
  if (!xHasLink) {
    return [];
  }

  return [
    !xPlanBlocked &&
      options.xLinkPostsBlockedOnCloud &&
      pealCallout(h, {
        action: [
          pealButton(h, {
            children: ["Remove links for X"],
            onPress: options.onRemoveXLinksForCloud,
            size: "sm",
            variant: "secondary",
          }),
        ],
        body: `X charges ${formatUsdCents(xApiCostCents.linkPost, { showZeroDecimals: true })} for each one. Remove the links here (your other networks keep them), or use your own X app in Settings > Billing.`,
        key: "composer-x-link-blocked",
        title: "X posts can't have links",
        tone: "danger",
      }),
    (options.planNotice ?? null) === null &&
      !options.xLinkPostsBlockedOnCloud &&
      renderXLinkPriceCallout(h, options, xMainHasLink),
    !options.xLinkPostsBlockedOnCloud &&
      h.div.key("composer-x-link-confirm").children(
        pealSwitch(h, {
          checked: options.draft.xLinkCapConfirmed,
          label: "I know X charges me for this link",
          name: "x-link-cap-confirm",
          onToggle: options.onToggleXLinkCapConfirmed,
        }),
      ),
  ] as const;
};

const renderXNotices = <M>(
  h: Html.H<M>,
  options: ComposerViewOptions<M>,
  evaluation: ComposerDraftEvaluation,
) => {
  const { xPlanBlocked, xSelected } = evaluation;

  return [
    xSelected && (options.planNotice ?? null),
    xPlanBlocked &&
      pealCallout(h, {
        action: [
          pealButton(h, {
            children: ["Remove X"],
            onPress: options.onTogglePlatform("x"),
            size: "sm",
            variant: "secondary",
          }),
        ],
        body: "Remove X to schedule this post to your other networks. To post to X, upgrade or add your own X app in Settings → Billing.",
        key: "composer-x-not-on-plan",
        title: "The Free plan doesn't include X posts",
        tone: "danger",
      }),
    ...renderXLinkNotices(h, options, evaluation),
  ] as const;
};

const renderPerAccountFirstComments = <M>(
  h: Html.H<M>,
  firstCommentLines: ReturnType<typeof formatFirstCommentLines>,
) =>
  h.div
    .key("composer-per-target-first-comments")
    .class(
      "space-y-1 rounded-lg border border-ui-border-base bg-ui-bg-subtle px-3.5 py-2.5 txt-compact-xsmall text-ui-fg-subtle break-words",
    )
    .children(
      h.p.class("txt-compact-xsmall-plus text-ui-fg-base").children("First comments per account"),
      ...firstCommentLines.map((line) =>
        h.p.key(`composer-fc-${line.key}`).children(line.formatted),
      ),
    );

const renderFirstCommentFields = <M>(
  h: Html.H<M>,
  options: ComposerViewOptions<M>,
  firstComment: FirstCommentViewState,
) => {
  const { draft } = options;
  const {
    firstCommentLines,
    hasPerTargetFirstComments,
    showYouTubeFirstCommentNote,
    supportsFirstComment,
  } = firstComment;

  return [
    supportsFirstComment &&
      pealInput(h, {
        id: "composer-first-comment",
        label: "First comment",
        onInput: options.onChangeFirstComment,
        placeholder: hasPerTargetFirstComments
          ? "One comment for every account"
          : "Links or hashtags, right after the post",
        value: draft.firstComment,
      }),
    showYouTubeFirstCommentNote &&
      h.p
        .key("composer-youtube-first-comment-unavailable")
        .class("txt-compact-xsmall text-ui-fg-subtle")
        .children("YouTube comments aren't available yet. Your video will publish without one."),
    supportsFirstComment &&
      hasPerTargetFirstComments &&
      h.p
        .key("composer-first-comment-replace-note")
        .class("txt-compact-xsmall text-ui-fg-muted")
        .children("Writing here replaces the comments set per account."),
    hasPerTargetFirstComments && renderPerAccountFirstComments(h, firstCommentLines),
  ] as const;
};

const renderSelfReplyField = <M>(h: Html.H<M>, options: ComposerViewOptions<M>) => {
  const { draft } = options;
  const sharedTrailingCount = Math.max(0, (draft.preservedParts?.tail.length ?? 0) - 1);
  const selfReplyLabel = `Self-reply (2/${String(2 + sharedTrailingCount)})`;
  const threadLimit = tightestTextLimit(
    draft.platforms.filter((platform) => platform === "x" || platform === "bluesky"),
  );
  const selfReplyCount =
    draft.threadFollowUp.trim().length > 0 && threadLimit !== null
      ? characterCount(draft.threadFollowUp, threadLimit, threadLimit.platform)
      : undefined;

  return pealTextarea(h, {
    ...selfReplyCount,
    id: "composer-thread-followup",
    label: selfReplyLabel,
    onInput: options.onChangeThreadFollowUp,
    placeholder: "The second part of a thread",
    rows: 2,
    value: draft.threadFollowUp,
  });
};

const renderXOverrideField = <M>(h: Html.H<M>, options: ComposerViewOptions<M>) => {
  const { draft } = options;
  const xPrimaryLimit = platformRules.x.textLimits[0];
  const xOverrideCount =
    xPrimaryLimit !== undefined ? characterCount(draft.xOverrideText, xPrimaryLimit) : undefined;

  return pealTextarea(h, {
    ...xOverrideCount,
    id: "composer-x-override",
    label: "X override",
    onInput: options.onChangeXOverride,
    placeholder: "A shorter version for X",
    rows: 2,
    value: draft.xOverrideText,
  });
};

const renderXReplyOverrideNote = <M>(h: Html.H<M>, draft: ComposerDraft) =>
  draft.xThreadFollowUpOverride !== undefined &&
  draft.xThreadFollowUpOverride !== null &&
  h.p
    .class("txt-compact-xsmall text-ui-fg-muted")
    .children(
      `X self-reply override active (links stripped for X; Bluesky keeps original self-reply): "${draft.xThreadFollowUpOverride || "(empty)"}"`,
    );

const renderMoreFields = <M>(
  h: Html.H<M>,
  options: ComposerViewOptions<M>,
  {
    evaluation,
    firstComment,
  }: { readonly evaluation: ComposerDraftEvaluation; readonly firstComment: FirstCommentViewState },
) => {
  const { draft } = options;
  const { xUsesComposer } = evaluation;
  const { hasPerTargetFirstComments, showYouTubeFirstCommentNote, supportsFirstComment } =
    firstComment;
  const supportsThread = draft.platforms.includes("x") || draft.platforms.includes("bluesky");
  const moreFieldsTitle = capitalizeFirst(
    [
      ...(supportsFirstComment || showYouTubeFirstCommentNote ? ["first comment"] : []),
      ...(supportsThread ? ["self-reply"] : []),
      ...(xUsesComposer ? ["text for X"] : []),
    ].join(", "),
  );

  if (moreFieldsTitle.length === 0) {
    return false;
  }

  return h.div
    .key("composer-more-box")
    .class("rounded-lg bg-ui-bg-base shadow-elevation-card-rest")
    .children(
      settingsDisclosure(h, {
        children: [
          xUsesComposer && renderXOverrideField(h, options),
          ...renderFirstCommentFields(h, options, firstComment),
          supportsThread && renderSelfReplyField(h, options),
          xUsesComposer && renderXReplyOverrideNote(h, draft),
        ],
        key: "composer-more",
        open:
          hasPerTargetFirstComments ||
          [draft.xOverrideText, draft.firstComment, draft.threadFollowUp].some(
            (text) => text.length > 0,
          ),
        title: moreFieldsTitle,
      }),
    );
};

const renderInfoCallout = <M>(
  h: Html.H<M>,
  key: string,
  notice: { readonly body: string; readonly title: string } | null,
) =>
  notice !== null && pealCallout(h, { body: notice.body, key, title: notice.title, tone: "info" });

const renderComposerFields = <M>(
  h: Html.H<M>,
  options: ComposerViewOptions<M>,
  {
    evaluation,
    firstComment,
  }: { readonly evaluation: ComposerDraftEvaluation; readonly firstComment: FirstCommentViewState },
) => {
  const { draft } = options;
  const ownVersionNotice = formatOwnVersionNotice(draft, options.connections);
  const allTargetsHaveOwnVersions =
    draft.platforms.length > 0 &&
    draft.platforms.every(
      (platform) => !platformSummaryOf(draft, platform, options.connections).usesSharedContent,
    );
  const preservedPartsNotice = formatPreservedPartsNotice(draft.preservedParts);
  const keptSettingsNotice = formatKeptSettingsNotice(draft, options.connections);
  const accountChanges = targetAccountChanges({ connections: options.connections, ...draft });

  return h.div
    .key("composer-fields")
    .class("space-y-6")
    .children(
      renderPlatformPicker(h, options),
      pealInput(h, {
        ...(draft.platforms.includes("youtube") ? { hint: "Required for YouTube" } : {}),
        id: "composer-title",
        label: "Title",
        onInput: options.onChangeTitle,
        value: draft.title,
      }),
      allTargetsHaveOwnVersions && renderInfoCallout(h, "composer-own-version", ownVersionNotice),
      pealTextarea(h, {
        autofocus: true,
        ...postCopyCountOf(draft, options.connections),
        id: "composer-body",
        label: "Post copy",
        onInput: options.onChangeText,
        rows: 5,
        value: draft.text,
      }),
      ...renderXNotices(h, options, evaluation),
      renderMoreFields(h, options, { evaluation, firstComment }),
      renderInfoCallout(h, "composer-preserved-parts", preservedPartsNotice),
      !allTargetsHaveOwnVersions && renderInfoCallout(h, "composer-own-version", ownVersionNotice),
      accountChanges !== undefined &&
        pealCallout(h, {
          body: accountChanges,
          key: "composer-account-changes",
          title: "Check the accounts of this post",
          tone: "warning",
        }),
      renderInfoCallout(h, "composer-kept-settings", keptSettingsNotice),
    );
};

const renderInstagramFormat = <M>(h: Html.H<M>, options: ComposerViewOptions<M>) => {
  const { draft } = options;

  return h.div.class("space-y-2").children(
    h.span.class("block txt-compact-small-plus text-ui-fg-base").children("Instagram format"),
    h.div.children(
      pealSegmented(h, {
        ariaLabel: "Instagram format",
        items: (["feed", "reel", "story"] as const).map((format) => ({
          children: [instagramFormatLabels[format]],
          id: format,
        })),
        onSelect: options.onChangeInstagramFormat,
        value: draft.instagramFormat,
      }),
    ),
  );
};

const renderTikTokPanel = <M>(
  h: Html.H<M>,
  options: ComposerViewOptions<M>,
  selectedMedia: readonly SampleMediaAsset[],
) => {
  const { draft } = options;

  return (
    options.onChangeTiktokOptions !== undefined &&
    renderTikTokDirectPostPanel(h, {
      accountId: resolveTargetAccountsForPlatform(
        "tiktok",
        options.connections,
        draft.targetIdByKey,
        draft.targetFirstComments,
      ).accountIds[0],
      connections: options.connections,
      creatorInfo: options.tiktokCreatorInfo ?? null,
      ...(options.tiktokCreatorInfoError !== undefined
        ? { creatorInfoError: options.tiktokCreatorInfoError }
        : {}),
      ...(options.tiktokCreatorInfoStatus !== undefined
        ? { creatorInfoStatus: options.tiktokCreatorInfoStatus }
        : {}),
      ...(options.isLiveMode !== undefined ? { isLiveMode: options.isLiveMode } : {}),
      ...(options.onRetryTikTokCreatorInfo !== undefined
        ? { onRetryCreatorInfo: options.onRetryTikTokCreatorInfo }
        : {}),
      isPhotoPost:
        Array.isReadonlyArrayNonEmpty(selectedMedia) &&
        selectedMedia.every(({ contentType }) => contentType.startsWith("image/")),
      onUpdateTikTok: options.onChangeTiktokOptions,
      tiktokOptions: draft.tiktokOptions ?? {},
    })
  );
};

const renderTikTokDelivery = <M>(
  h: Html.H<M>,
  options: ComposerViewOptions<M>,
  selectedMedia: readonly SampleMediaAsset[],
) => {
  const { draft } = options;

  return h.div.class("space-y-4").children(
    h.div.class("space-y-2").children(
      h.span.class("block txt-compact-small-plus text-ui-fg-base").children("TikTok delivery mode"),
      h.div.children(
        pealSegmented(h, {
          ariaLabel: "TikTok delivery mode",
          items: [
            { children: ["Direct Post"], id: "directPost" as const },
            { children: ["Draft / Inbox Mode"], id: "draftInbox" as const },
          ],
          onSelect: options.onChangeTiktokMode,
          value: draft.tiktokMode,
        }),
      ),
    ),
    draft.tiktokMode === "directPost" && renderTikTokPanel(h, options, selectedMedia),
  );
};

const renderYouTubeOptions = <M>(h: Html.H<M>, options: ComposerViewOptions<M>) => {
  const onUpdateYouTube = options.onChangeYoutubeOptions;
  if (onUpdateYouTube === undefined) {
    return false;
  }

  const youtubeOptions = options.draft.youtubeOptions ?? {};
  const currentPrivacy = youtubeOptions.privacy ?? "public";
  const youtubePrivacyLabels = {
    private: "Private",
    public: "Public",
    unlisted: "Unlisted",
  } as const;

  return h.div.class("space-y-2.5").children(
    h.span.class("block txt-compact-small-plus text-ui-fg-base").children("YouTube visibility"),
    h.div.children(
      pealSegmented(h, {
        ariaLabel: "YouTube visibility",
        items: (["public", "unlisted", "private"] as const).map((privacy) => ({
          children: [youtubePrivacyLabels[privacy]],
          id: privacy,
        })),
        onSelect: (privacy) => onUpdateYouTube({ ...youtubeOptions, privacy }),
        value: currentPrivacy,
      }),
    ),
    pealSwitch(h, {
      checked: youtubeOptions.madeForKids === true,
      label: "Made for kids (COPPA audience setting)",
      name: "youtube-made-for-kids",
      onToggle: (checked) => onUpdateYouTube({ ...youtubeOptions, madeForKids: checked }),
    }),
  );
};

const renderFormatOptions = <M>(
  h: Html.H<M>,
  options: ComposerViewOptions<M>,
  selectedMedia: readonly SampleMediaAsset[],
) => {
  const { draft } = options;
  const instagramSelected = draft.platforms.includes("instagram");
  const threadsPlaces = draft.platforms.includes("threads") ? options.threadsPlaces : undefined;
  const tiktokSelected = draft.platforms.includes("tiktok");
  const youtubeSelected = draft.platforms.includes("youtube");

  return (
    (instagramSelected || tiktokSelected || youtubeSelected || threadsPlaces !== undefined) &&
    pealCard(h, {
      children: [
        h.div
          .class("space-y-4")
          .children(
            instagramSelected && renderInstagramFormat(h, options),
            threadsPlaces !== undefined && threadsPlacePicker(h, threadsPlaces),
            tiktokSelected && renderTikTokDelivery(h, options, selectedMedia),
            youtubeSelected && renderYouTubeOptions(h, options),
          ),
      ],
      title: "Format options",
    })
  );
};

const renderIssues = <M>(h: Html.H<M>, evaluation: ComposerDraftEvaluation) => {
  const issueGroups = evaluation.platformValidations.filter((entry) => entry.issues.length > 0);

  return (
    Array.isReadonlyArrayNonEmpty(issueGroups) &&
    pealCallout(h, {
      body: issueGroups
        .flatMap((entry) =>
          entry.issues.map(
            (issue) => `${socialPlatformMeta[entry.platform].label}: ${issue.message}`,
          ),
        )
        .join("\n"),
      key: "composer-issues",
      title: "Fix before scheduling",
      tone: "warning",
    })
  );
};

const renderPreviewAuthor = <M>(
  h: Html.H<M>,
  options: ComposerViewOptions<M>,
  preview: ComposerPreview,
) => {
  const { draft } = options;

  return h.div.children(
    h.div.class("flex min-w-0 items-center gap-2.5").children(
      h.span
        .attr("aria-hidden", "true")
        .class(
          "flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ui-fg-base txt-compact-xsmall-plus text-ui-fg-on-inverted",
        )
        .children(initialsOf(preview.connection?.name ?? "Peal")),
      h.div
        .class("min-w-0")
        .children(
          h.p
            .class("truncate txt-compact-small-plus text-ui-fg-base")
            .children(preview.connection?.name ?? socialPlatformMeta[preview.platform].label),
          h.p
            .class("truncate txt-compact-xsmall text-ui-fg-muted")
            .children(
              `${preview.connection?.handle ?? "@workspace"} · ${formatDateTimeInZone(draft.scheduledAt, options.timeZone, draft.scheduledAtLabel)}`,
            ),
        ),
    ),
  );
};

const renderPreviewFirstComment = <M>(
  h: Html.H<M>,
  draft: ComposerDraft,
  { firstCommentLines, hasPerTargetFirstComments }: FirstCommentViewState,
) =>
  h.div
    .class(
      "mt-3 space-y-1 border-t border-ui-border-base pt-3 txt-compact-xsmall text-ui-fg-subtle",
    )
    .children(
      hasPerTargetFirstComments
        ? firstCommentLines.map((line) =>
            h.p.key(`preview-fc-${line.key}`).children(line.formatted),
          )
        : [
            h.p
              .key("preview-fc-heading")
              .class("txt-compact-xsmall-plus text-ui-fg-muted")
              .children("First comment"),
            h.p
              .key("preview-fc-body")
              .class("mt-0.5 txt-small text-ui-fg-base")
              .children(firstCommentLines[0]?.text ?? draft.firstComment),
          ],
    );

const renderPreviewThread = <M>(
  h: Html.H<M>,
  options: ComposerViewOptions<M>,
  preview: ComposerPreview,
) => {
  const isThreadPlatform = platformRules[preview.platform].followUps?.kind === "thread";
  if (!isThreadPlatform) {
    return [];
  }

  const previewHasFollowUp = preview.followUp.trim().length > 0;
  const previewTotalThreadParts = 1 + (previewHasFollowUp ? 1 : 0) + preview.trailingParts.length;

  return [
    previewHasFollowUp &&
      h.div
        .class("mt-3 border-t border-ui-border-base pt-3 txt-compact-xsmall text-ui-fg-subtle")
        .children(
          h.p
            .class("txt-compact-xsmall-plus text-ui-fg-muted")
            .children(`Self-reply · 2/${String(previewTotalThreadParts)}`),
          h.p
            .class("mt-0.5 whitespace-pre-wrap wrap-anywhere txt-small text-ui-fg-base")
            .children(preview.followUp),
        ),
    ...(Array.isReadonlyArrayNonEmpty(preview.trailingParts)
      ? renderPreviewTrailingParts(h, {
          mediaAssets: options.mediaAssets,
          previewHasFollowUp,
          previewTotalThreadParts,
          previewTrailingParts: preview.trailingParts,
        })
      : []),
  ] as const;
};

const renderPreviewCard = <M>(
  h: Html.H<M>,
  options: ComposerViewOptions<M>,
  {
    firstComment,
    preview,
  }: { readonly firstComment: FirstCommentViewState; readonly preview: ComposerPreview },
) => {
  const { draft } = options;

  return h.div
    .attrs({ "aria-label": "Post preview", role: "group", tabindex: "0" })
    .class(
      "max-h-96 overflow-y-auto rounded-lg bg-ui-bg-base p-4 shadow-elevation-card-rest focus-visible:outline-hidden focus-visible:shadow-borders-interactive-with-active lg:max-h-none",
    )
    .children(
      renderPreviewAuthor(h, options, preview),
      h.p
        .class("mt-3 whitespace-pre-wrap wrap-anywhere txt-small text-ui-fg-base")
        .children(preview.text.trim().length > 0 ? preview.text : "Start writing your post…"),
      Array.isReadonlyArrayNonEmpty(preview.media) &&
        h.div.class("mt-3 space-y-1.5").children(
          preview.media.map((asset) =>
            renderMediaAttachment(h, {
              key: `preview-media-${asset.id}`,
              mediaId: asset.id,
              ownAltText: draft.altTextByMediaId?.[asset.id],
              resolved: { ...asset, fileName: asset.filename },
            }),
          ),
        ),
      firstComment.previewShowsFirstComment && renderPreviewFirstComment(h, draft, firstComment),
      ...renderPreviewThread(h, options, preview),
    );
};

const renderPreview = <M>(
  h: Html.H<M>,
  options: ComposerViewOptions<M>,
  {
    firstComment,
    preview,
  }: { readonly firstComment: FirstCommentViewState; readonly preview: ComposerPreview | null },
) => {
  const { draft } = options;

  return h.section.class("space-y-3").children(
    h.div.class("flex min-h-9 flex-wrap items-center justify-between gap-3").children(
      h.h2.class("h3-core text-ui-fg-base").children("Preview"),
      preview !== null &&
        pealSegmented(h, {
          ariaLabel: "Preview connection",
          className: "max-[24rem]:gap-0",
          items: draft.platforms.map((platform) => ({
            ariaLabel: `Preview ${socialPlatformMeta[platform].label}`,
            children: [pealPlatformIcon(h, platform)],
            id: platform,
          })),
          onSelect: options.onSelectPreviewPlatform,
          value: preview.platform,
        }),
    ),

    preview === null &&
      h.p
        .class("txt-compact-xsmall text-ui-fg-muted")
        .children("Pick an account to see the preview."),
    preview !== null && renderPreviewCard(h, options, { firstComment, preview }),
    ...(preview !== null
      ? renderOtherVersions(h, {
          connections: options.connections,
          mediaAssets: options.mediaAssets,
          platform: preview.platform,
          versions: preview.otherVersions,
        })
      : []),
  );
};

const renderMediaSection = <M>(h: Html.H<M>, options: ComposerViewOptions<M>) => {
  const { draft } = options;

  return h.section
    .class("space-y-3")
    .children(
      h.h2.class("h3-core text-ui-fg-base").children("Media"),
      Array.isReadonlyArrayEmpty(options.mediaAssets) && draft.mediaIds.length === 0
        ? (options.mediaNotice ??
            h.p
              .class("txt-compact-small text-ui-fg-muted")
              .children("Files you upload in Media show up here."))
        : h.div
            .class("overflow-hidden rounded-lg bg-ui-bg-base shadow-elevation-card-rest")
            .children(
              h.lazy(
                renderComposerMediaList<M>,
                "composer-media",
                options.mediaAssets,
                draft.mediaIds,
                options.mediaVisibleCount ?? COMPOSER_MEDIA_PAGE_SIZE,
                options.onToggleMedia,
                options.onLoadMoreMedia,
              ),
            ),
    );
};

/**
 * Full 8-platform social Composer body with live `@peal/shared/PostText` measurement,
 * live X API `$0.20` link-post guardrail, IG Story/Reel/Feed format, TikTok Direct/Draft mode,
 * first comments, threads, and zero-recompression media picker.
 */
export const composerView = <M>(
  h: Html.H<M>,
  options: ComposerViewOptions<M>,
  precomputed?: ComposerDraftEvaluation,
) => {
  const evaluation = precomputed ?? evaluateComposerFromOptions(options);
  const activePreviewPlatform = activePreviewPlatformOf(options);
  const firstComment = resolveFirstCommentViewState({
    activePreviewPlatform,
    connections: options.connections,
    draft: options.draft,
    youtubeFirstCommentEnabled: options.youtubeFirstCommentEnabled ?? false,
  });
  const preview =
    activePreviewPlatform === null
      ? null
      : resolvePreview(options, activePreviewPlatform, evaluation.selectedMedia);

  return h.div
    .class("grid grid-cols-1 gap-8 lg:grid-cols-12")
    .children(
      h.div
        .class("space-y-6 lg:col-span-7")
        .children(
          renderComposerFields(h, options, { evaluation, firstComment }),
          renderFormatOptions(h, options, evaluation.selectedMedia),
        ),
      h.div
        .class("space-y-8 lg:col-span-5")
        .children(
          renderIssues(h, evaluation),
          renderPreview(h, options, { firstComment, preview }),
          renderMediaSection(h, options),
        ),
    );
};
