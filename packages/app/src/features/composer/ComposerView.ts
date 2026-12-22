import type { SocialPlatform } from "@peal/shared/Platforms";
import { allSocialPlatforms } from "@peal/shared/Platforms";
import { measureText, platformRules, validatePostPart, xLinksIn } from "@peal/shared/PostText";
import { xApiCostCents } from "@peal/shared/Pricing";
import {
  cx,
  formatUsdCents,
  initialsOf,
  PealBadge,
  PealButton,
  PealCallout,
  PealCard,
  PealInput,
  PealMeter,
  PealSwitch,
  PealTextarea,
  socialPlatformMeta,
} from "@peal/ui/app";
import * as Schema from "effect/Schema";
import type { Html } from "effect/ui/html";
import { parseDimensionsString, parseDurationLabelMs } from "../../app/AppHelpers.ts";
import {
  defaultFutureScheduleInZone,
  formatDateTimeInZone,
  utcToLocalDateTimeInput,
  validateScheduleForPublish,
} from "../../app/ScheduleTime.ts";
import type { SampleConnection, SampleMediaAsset } from "../../state/WorkspaceData.ts";
import { TargetFirstComment } from "../../state/WorkspaceData.ts";
import {
  formatFirstCommentLines,
  hasDistinctOrSubsetTargetComments,
} from "../publish/FirstCommentDisplay.ts";

export const ComposerDraft = Schema.Struct({
  dayOfWeek: Schema.Literals(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]),
  editingPostId: Schema.NullOr(Schema.String),
  firstComment: Schema.String,
  instagramFormat: Schema.Literals(["feed", "reel", "story"]),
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
  scheduledAt: Schema.optional(Schema.NullOr(Schema.String)),
  scheduledAtLabel: Schema.String,
  scheduledAtLocal: Schema.optional(Schema.String),
  targetFirstComments: Schema.optional(Schema.Array(TargetFirstComment)),
  targetIdByKey: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  text: Schema.String,
  threadFollowUp: Schema.String,
  tiktokMode: Schema.Literals(["directPost", "draftInbox"]),
  title: Schema.String,
  xLinkCapConfirmed: Schema.Boolean,
  xOverrideText: Schema.String,
  xThreadFollowUpOverride: Schema.optional(Schema.NullOr(Schema.String)),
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
  } else if (connections.length === 0) {
    platforms = [];
  } else {
    const connectedSet = new Set(connections.map((item) => item.platform));
    const preferred = DEFAULT_PREFERRED_PLATFORMS.filter((platform) => connectedSet.has(platform));
    if (preferred.length > 0) {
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

export interface ComposerViewOptions<M> {
  readonly connections: readonly SampleConnection[];
  readonly draft: ComposerDraft;
  readonly mediaAssets: readonly SampleMediaAsset[];
  readonly onChangeFirstComment: (value: string) => M;
  readonly onChangeInstagramFormat: (format: "feed" | "reel" | "story") => M;
  readonly onChangeScheduledAt: (value: string) => M;
  readonly onChangeText: (value: string) => M;
  readonly onChangeThreadFollowUp: (value: string) => M;
  readonly onChangeTiktokMode: (mode: "directPost" | "draftInbox") => M;
  readonly onChangeTitle: (value: string) => M;
  readonly onChangeXOverride: (value: string) => M;
  readonly onMoveXLinkToReply: M;
  readonly onPickNextQueueSlot?: M;
  readonly onRemoveXLinksForCloud: M;
  readonly onSaveDraft: M;
  readonly onSchedulePost: M;
  readonly onSelectPreviewPlatform: (platform: SocialPlatform) => M;
  readonly onSubmitForReview: M;
  readonly onToggleMedia: (mediaId: string) => M;
  readonly onTogglePlatform: (platform: SocialPlatform) => M;
  readonly onToggleXLinkCapConfirmed: (confirmed: boolean) => M;
  readonly previewPlatform: SocialPlatform | null;
  readonly savedNotice: string | null;
  readonly timeZone: string;
  /** True on Peal Cloud unless the workspace uses BYO X App (`byoApp`) or self-hosted mode. */
  readonly xLinkPostsBlockedOnCloud: boolean;
}

const instagramFormatLabels: Readonly<Record<"feed" | "reel" | "story", string>> = {
  feed: "Feed / Carousel",
  reel: "Reel",
  story: "Story (Photo / Video)",
};

const textForPlatform = (draft: ComposerDraft, platform: SocialPlatform): string =>
  platform === "x" && draft.xOverrideText.trim().length > 0 ? draft.xOverrideText : draft.text;

const followUpForPlatform = (draft: ComposerDraft, platform: SocialPlatform): string =>
  platform === "x" &&
  draft.xThreadFollowUpOverride !== undefined &&
  draft.xThreadFollowUpOverride !== null
    ? draft.xThreadFollowUpOverride
    : draft.threadFollowUp;

const formatCheckCountLabel = (count: number): string =>
  count === 1 ? "1 check" : `${String(count)} checks`;

export const evaluateComposerDraft = (
  draft: ComposerDraft,
  mediaAssets: readonly SampleMediaAsset[],
  xLinkPostsBlockedOnCloud = true,
  connections?: readonly SampleConnection[],
) => {
  const selectedMediaIds = new Set(draft.mediaIds);
  const selectedMedia =
    selectedMediaIds.size === 0
      ? []
      : mediaAssets.filter((asset) => selectedMediaIds.has(asset.id));
  const selectedMediaInputs = selectedMedia.map((asset) => {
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
      altText: asset.altText,
      byteSize: asset.byteSize,
      contentType: asset.contentType,
      ...(durationMs !== undefined ? { durationMs } : {}),
      ...(height !== undefined ? { height } : {}),
      ...(width !== undefined ? { width } : {}),
    };
  });
  const hasSelectedVideo = selectedMedia.some(
    (asset) => asset.contentType === "video/mp4" || asset.contentType === "video/quicktime",
  );
  const xSelected = draft.platforms.includes("x");
  const xEffectiveText = textForPlatform(draft, "x");
  const xEffectiveFollowUp = followUpForPlatform(draft, "x");
  const xMainLinks = xSelected ? xLinksIn(xEffectiveText) : [];
  const xReplyLinks = xSelected ? xLinksIn(xEffectiveFollowUp) : [];
  const xMainHasLink = xMainLinks.length > 0;
  const xReplyHasLink = xReplyLinks.length > 0;
  let xDetectedLinks: typeof xMainLinks;
  if (xMainLinks.length === 0) {
    xDetectedLinks = xReplyLinks;
  } else if (xReplyLinks.length === 0) {
    xDetectedLinks = xMainLinks;
  } else {
    xDetectedLinks = [...xMainLinks, ...xReplyLinks];
  }
  const xHasLink = xMainHasLink || xReplyHasLink;
  const xLinkBlocked = xHasLink && (xLinkPostsBlockedOnCloud || !draft.xLinkCapConfirmed);
  const connectedPlatforms =
    connections !== undefined ? new Set(connections.map((item) => item.platform)) : null;
  const trimmedFirstComment = draft.firstComment.trim();

  const platformValidations = draft.platforms.map((platform) => {
    const text = textForPlatform(draft, platform);
    const rules = platformRules[platform];
    const primaryLimit = rules.textLimits[0];
    const length = primaryLimit === undefined ? text.length : measureText(text, primaryLimit.unit);
    const maximum = primaryLimit?.maximum ?? 3000;
    const targetOptions =
      platform === "instagram"
        ? ({
            format: draft.instagramFormat === "story" ? "story" : "feed",
            platform: "instagram",
          } as const)
        : undefined;
    const baseIssues = validatePostPart(platform, text, selectedMediaInputs, targetOptions);

    const extraIssues: { readonly code: string; readonly message: string }[] = [];

    if (connectedPlatforms !== null && !connectedPlatforms.has(platform)) {
      extraIssues.push({
        code: "platform_not_connected",
        message: `Connect a ${socialPlatformMeta[platform].label} account in Settings → Connections before scheduling.`,
      });
    }

    if (platform === "instagram" && draft.instagramFormat === "reel" && !hasSelectedVideo) {
      extraIssues.push({
        code: "instagram_reel_video_required",
        message: "Instagram Reels require at least one MP4 or MOV video attachment.",
      });
    }

    if (platform === "x" || platform === "bluesky") {
      const followText = followUpForPlatform(draft, platform).trim();
      if (followText.length > 0 && primaryLimit !== undefined) {
        const followLength = measureText(followText, primaryLimit.unit);
        if (followLength > primaryLimit.maximum) {
          extraIssues.push({
            code: "followup_too_long",
            message: `Self-reply exceeds ${socialPlatformMeta[platform].label} limit (${String(followLength)} / ${String(primaryLimit.maximum)}).`,
          });
        }
      }
    }

    if (
      (platform === "linkedin" ||
        platform === "instagram" ||
        platform === "facebook" ||
        platform === "youtube") &&
      trimmedFirstComment.length > 0 &&
      primaryLimit !== undefined
    ) {
      const commentLimit = Math.min(primaryLimit.maximum, 2200);
      const commentLen = measureText(trimmedFirstComment, primaryLimit.unit);
      if (commentLen > commentLimit) {
        extraIssues.push({
          code: "first_comment_too_long",
          message: `First comment exceeds ${socialPlatformMeta[platform].label} limit (${String(commentLen)} / ${String(commentLimit)}).`,
        });
      }
    }

    return {
      issues: extraIssues.length === 0 ? baseIssues : [...baseIssues, ...extraIssues],
      length,
      maximum,
      platform,
      unit: primaryLimit?.unit ?? "codePoints",
    };
  });

  const issueCount = platformValidations.reduce((sum, entry) => sum + entry.issues.length, 0);
  const hasBlockingIssues =
    draft.platforms.length === 0 ||
    xLinkBlocked ||
    platformValidations.some((entry) => entry.issues.length > 0);

  return {
    hasBlockingIssues,
    issueCount,
    platformValidations,
    selectedMedia,
    xDetectedLinks,
    xHasLink,
    xLinkBlocked,
    xMainHasLink,
    xSelected,
  };
};

type ComposerDraftEvaluation = ReturnType<typeof evaluateComposerDraft>;

/** Sticky Composer footer bar keeping scheduling & submit actions always above the fold. */
export const ComposerStickyFooter = <M>(
  h: Html.H<M>,
  options: ComposerViewOptions<M>,
  precomputed?: ComposerDraftEvaluation,
) => {
  const { draft } = options;
  const { hasBlockingIssues, issueCount, xLinkBlocked } =
    precomputed ??
    evaluateComposerDraft(
      draft,
      options.mediaAssets,
      options.xLinkPostsBlockedOnCloud,
      options.connections,
    );
  const scheduleInputValue =
    draft.scheduledAtLocal ?? utcToLocalDateTimeInput(draft.scheduledAt, options.timeZone);
  const scheduleValidation = validateScheduleForPublish({
    scheduledAt: draft.scheduledAt,
    scheduledAtLocal: scheduleInputValue,
    timeZone: options.timeZone,
  });
  const scheduleBlocked = !scheduleValidation.ok;
  const totalChecks = Math.max(1, issueCount + (xLinkBlocked ? 1 : 0) + (scheduleBlocked ? 1 : 0));

  return h.footer
    .class(
      "sticky bottom-0 z-10 shrink-0 border-t border-gray-200 bg-gray-50/95 px-4 py-3 backdrop-blur-xs md:px-7 dark:border-obsidian-800 dark:bg-obsidian-950/95 lg:static",
    )
    .children(
      h.div.class("flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between").children(
        h.div.class("flex flex-wrap items-start gap-2").children(
          PealInput(h, {
            className: "w-full sm:w-56",
            error: scheduleValidation.ok ? null : scheduleValidation.message,
            hideLabel: true,
            id: "composer-schedule-at",
            label: `Schedule time (${options.timeZone})`,
            onInput: options.onChangeScheduledAt,
            type: "datetime-local",
            value: scheduleInputValue,
          }),
          h.div.class("flex min-h-10 flex-wrap items-center gap-2").children(
            options.onPickNextQueueSlot !== undefined &&
              PealButton(h, {
                children: ["Next queue slot"],
                key: "composer-next-queue-slot",
                onPress: options.onPickNextQueueSlot,
                size: "sm",
                variant: "secondary",
              }),
            PealBadge(h, {
              label: options.timeZone,
              tone: "neutral",
            }),
            PealBadge(h, {
              label:
                hasBlockingIssues || scheduleBlocked ? formatCheckCountLabel(totalChecks) : "Ready",
              tone: hasBlockingIssues || scheduleBlocked ? "yellow" : "success",
            }),
          ),
        ),
        h.div.class("flex flex-wrap items-center justify-end gap-2").children(
          PealButton(h, {
            children: ["Save draft"],
            disabled: draft.platforms.length === 0,
            focusableWhenDisabled: true,
            onPress: options.onSaveDraft,
            size: "sm",
            variant: "secondary",
          }),
          PealButton(h, {
            children: ["Send for review"],
            disabled: hasBlockingIssues,
            focusableWhenDisabled: true,
            onPress: options.onSubmitForReview,
            size: "sm",
            variant: "lavender",
          }),
          PealButton(h, {
            children: ["Schedule"],
            disabled: hasBlockingIssues || scheduleBlocked,
            focusableWhenDisabled: true,
            onPress: options.onSchedulePost,
            size: "sm",
            variant: "primary",
          }),
        ),
      ),
    );
};

/**
 * Full 8-platform social Composer body with live `@peal/shared/PostText` measurement,
 * live X API `$0.20` link-post guardrail, IG Story/Reel/Feed format, TikTok Direct/Draft mode,
 * first comments, threads, and zero-recompression media picker.
 */
export const ComposerView = <M>(
  h: Html.H<M>,
  options: ComposerViewOptions<M>,
  precomputed?: ComposerDraftEvaluation,
) => {
  const { draft } = options;
  const {
    hasBlockingIssues,
    issueCount,
    platformValidations,
    selectedMedia,
    xDetectedLinks,
    xHasLink,
    xLinkBlocked,
    xMainHasLink,
    xSelected,
  } =
    precomputed ??
    evaluateComposerDraft(
      draft,
      options.mediaAssets,
      options.xLinkPostsBlockedOnCloud,
      options.connections,
    );
  const checkCount = Math.max(1, issueCount + (xLinkBlocked ? 1 : 0));
  const connectedPlatforms = new Set(options.connections.map((item) => item.platform));

  const instagramSelected = draft.platforms.includes("instagram");
  const tiktokSelected = draft.platforms.includes("tiktok");
  const supportsFirstComment =
    draft.platforms.includes("linkedin") ||
    draft.platforms.includes("instagram") ||
    draft.platforms.includes("facebook") ||
    draft.platforms.includes("youtube");
  const supportsThread = draft.platforms.includes("x") || draft.platforms.includes("bluesky");
  const activePreviewPlatform: SocialPlatform | null =
    options.previewPlatform !== null && draft.platforms.includes(options.previewPlatform)
      ? options.previewPlatform
      : (draft.platforms[0] ?? null);
  const previewConnection =
    activePreviewPlatform === null
      ? undefined
      : options.connections.find((connection) => connection.platform === activePreviewPlatform);
  const previewText =
    activePreviewPlatform === null ? "" : textForPlatform(draft, activePreviewPlatform);
  const previewFollowUp =
    activePreviewPlatform === null ? "" : followUpForPlatform(draft, activePreviewPlatform);
  const firstCommentLines = formatFirstCommentLines({
    connections: options.connections,
    firstComment: draft.firstComment,
    platforms: draft.platforms,
    targetFirstComments: draft.targetFirstComments,
    targetIdByKey: draft.targetIdByKey,
  });
  const hasPerTargetFirstComments =
    hasDistinctOrSubsetTargetComments({
      platforms: draft.platforms,
      targetFirstComments: draft.targetFirstComments,
      targetIdByKey: draft.targetIdByKey,
    }) ||
    (!supportsFirstComment && firstCommentLines.length > 0);
  const previewShowsFirstComment =
    firstCommentLines.length > 0 &&
    (hasPerTargetFirstComments ||
      activePreviewPlatform === "linkedin" ||
      activePreviewPlatform === "instagram" ||
      activePreviewPlatform === "facebook" ||
      activePreviewPlatform === "youtube");
  const previewShowsThread =
    previewFollowUp.trim().length > 0 &&
    (activePreviewPlatform === "x" || activePreviewPlatform === "bluesky");

  return h.div.class("grid grid-cols-1 gap-6 lg:grid-cols-12").children(
    // Left column: clean borderless editor & platform controls
    h.div.class("space-y-4 lg:col-span-7").children(
      options.savedNotice !== null &&
        PealCallout(h, {
          body: options.savedNotice,
          key: "composer-saved-notice",
          title: "Saved",
          tone: "success",
        }),
      h.div
        .key("composer-fields")
        .class("space-y-4")
        .children(
          h.div.class("space-y-2").children(
            h.span
              .class("block text-xs font-medium text-zinc-700 dark:text-zinc-300")
              .children("Connections"),
            h.div.class("flex flex-wrap gap-1.5").children(
              allSocialPlatforms.map((platform) => {
                const selected = draft.platforms.includes(platform);
                const connected = connectedPlatforms.has(platform);
                const disabled = !connected && !selected;

                return h.button
                  .key(platform)
                  .attrs({
                    "aria-pressed": selected ? "true" : "false",
                    ...(disabled ? { disabled: "" } : {}),
                    title: connected
                      ? socialPlatformMeta[platform].label
                      : `Connect ${socialPlatformMeta[platform].label} in Settings → Connections`,
                    type: "button",
                  })
                  .class(
                    cx(
                      "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                      disabled &&
                        "cursor-not-allowed opacity-50 border-gray-200 bg-gray-100 text-gray-400 dark:border-obsidian-700 dark:bg-obsidian-800 dark:text-obsidian-500",
                      !disabled && "cursor-pointer",
                      !disabled &&
                        (selected
                          ? "border-[#415eee] bg-[#415eee] text-white shadow-2xs"
                          : "border-gray-200 bg-white text-gray-600 hover:border-gray-300 hover:text-gray-950 dark:border-obsidian-700 dark:bg-obsidian-800 dark:text-obsidian-300 dark:hover:border-obsidian-600 dark:hover:text-white"),
                    ),
                  )
                  .on("click", options.onTogglePlatform(platform))
                  .children(
                    h.span.class(
                      cx(
                        "h-1.5 w-1.5 rounded-full",
                        selected ? "bg-white/90" : socialPlatformMeta[platform].dotClass,
                      ),
                    ),
                    socialPlatformMeta[platform].label,
                  );
              }),
            ),
            options.connections.length === 0 &&
              h.p
                .class("text-xs text-muted-foreground")
                .children("No social accounts connected yet. Add one in Settings → Connections."),
          ),
          PealInput(h, {
            id: "composer-title",
            label: "Title",
            onInput: options.onChangeTitle,
            placeholder: "Q4 Benchmark Carousel",
            value: draft.title,
          }),
          PealTextarea(h, {
            id: "composer-body",
            label: "Post copy",
            onInput: options.onChangeText,
            placeholder: "Write once, tailor per connection…",
            rows: 5,
            value: draft.text,
          }),
          xHasLink &&
            options.xLinkPostsBlockedOnCloud &&
            PealCallout(h, {
              action: [
                PealButton(h, {
                  children: ["Remove links for X"],
                  onPress: options.onRemoveXLinksForCloud,
                  size: "sm",
                  variant: "danger",
                }),
              ],
              body: `X charges ${formatUsdCents(xApiCostCents.linkPost, { showZeroDecimals: true })} for API posts or replies containing outbound links (${xDetectedLinks[0]?.url ?? ""}) vs $${(xApiCostCents.standardPost / 100).toFixed(3)} for standard posts, so X link posts are blocked on Peal Cloud. Strip links from X copy/replies (links stay intact on other connections), or switch to Bring Your Own X App in Billing.`,
              key: "composer-x-link-blocked",
              title: "X link posts are blocked on Peal Cloud",
              tone: "danger",
            }),
          xHasLink &&
            !options.xLinkPostsBlockedOnCloud &&
            PealCallout(h, {
              ...(xMainHasLink
                ? {
                    action: [
                      PealButton(h, {
                        children: ["Move link to self-reply"],
                        onPress: options.onMoveXLinkToReply,
                        size: "sm",
                        variant: "yellow",
                      }),
                    ],
                  }
                : {}),
              body: xMainHasLink
                ? `Outbound link detected (${xDetectedLinks[0]?.url ?? ""}). Move the link to a self-reply to protect main-post reach and confirm your BYO X App / self-hosted API link cost (${formatUsdCents(xApiCostCents.linkPost, { showZeroDecimals: true })}).`
                : `Self-reply includes an external link (${xDetectedLinks[0]?.url ?? ""}). Confirm below to schedule under your own X Developer App or self-hosted instance.`,
              key: "composer-x-link-byo",
              title: "X link post (BYO App / Self-hosted)",
              tone: "warning",
            }),
          xHasLink &&
            !options.xLinkPostsBlockedOnCloud &&
            h.div.key("composer-x-link-confirm").children(
              PealSwitch(h, {
                checked: draft.xLinkCapConfirmed,
                label: "Confirm X link post on own X App",
                name: "x-link-cap-confirm",
                onToggle: options.onToggleXLinkCapConfirmed,
              }),
            ),
          xSelected &&
            PealTextarea(h, {
              id: "composer-x-override",
              label: "X override",
              onInput: options.onChangeXOverride,
              placeholder: "Optional shorter hook for X…",
              rows: 2,
              value: draft.xOverrideText,
            }),
          supportsFirstComment &&
            PealInput(h, {
              id: "composer-first-comment",
              label: "First comment",
              onInput: options.onChangeFirstComment,
              placeholder: hasPerTargetFirstComments
                ? "Enter a single comment to replace per-target comments…"
                : "Auto-posted as the first comment…",
              value: draft.firstComment,
            }),
          supportsFirstComment &&
            hasPerTargetFirstComments &&
            h.p
              .key("composer-first-comment-replace-note")
              .class("text-[11px] text-muted-foreground")
              .children("Editing this field replaces per-target comments."),
          hasPerTargetFirstComments &&
            h.div
              .key("composer-per-target-first-comments")
              .class(
                "space-y-1 rounded-lg border border-border bg-gray-50 px-3 py-2 text-xs text-gray-700 break-words dark:bg-obsidian-800/80 dark:text-obsidian-200",
              )
              .children(
                h.p
                  .class("font-medium text-gray-900 dark:text-white")
                  .children("Per-target first comments"),
                ...firstCommentLines.map((line) =>
                  h.p.key(`composer-fc-${line.key}`).children(line.formatted),
                ),
              ),
          supportsThread &&
            PealTextarea(h, {
              id: "composer-thread-followup",
              label: "Self-reply (2/2)",
              onInput: options.onChangeThreadFollowUp,
              placeholder:
                xSelected && options.xLinkPostsBlockedOnCloud
                  ? "Follow-up details (links stripped for X on Peal Cloud)…"
                  : "Add links or follow-up details…",
              rows: 2,
              value: draft.threadFollowUp,
            }),
          xSelected &&
            draft.xThreadFollowUpOverride !== undefined &&
            draft.xThreadFollowUpOverride !== null &&
            h.p
              .class("text-[11px] text-muted-foreground")
              .children(
                `X self-reply override active (links stripped for X; Bluesky keeps original self-reply): "${draft.xThreadFollowUpOverride || "(empty)"}"`,
              ),
        ),
      (instagramSelected || tiktokSelected) &&
        PealCard(h, {
          children: [
            h.div.class("space-y-4").children(
              instagramSelected &&
                h.div.class("space-y-2").children(
                  h.span
                    .class("block text-xs font-medium text-zinc-700 dark:text-zinc-300")
                    .children("Instagram format"),
                  h.div.class("flex flex-wrap gap-1.5").children(
                    (["feed", "reel", "story"] as const).map((format) =>
                      PealButton(h, {
                        children: [instagramFormatLabels[format]],
                        onPress: options.onChangeInstagramFormat(format),
                        size: "sm",
                        variant: draft.instagramFormat === format ? "primary" : "secondary",
                      }),
                    ),
                  ),
                ),
              tiktokSelected &&
                h.div.class("space-y-2").children(
                  h.span
                    .class("block text-xs font-medium text-zinc-700 dark:text-zinc-300")
                    .children("TikTok delivery mode"),
                  h.div.class("flex flex-wrap gap-1.5").children(
                    PealButton(h, {
                      children: ["Direct Post"],
                      onPress: options.onChangeTiktokMode("directPost"),
                      size: "sm",
                      variant: draft.tiktokMode === "directPost" ? "primary" : "secondary",
                    }),
                    PealButton(h, {
                      children: ["Draft / Inbox Mode (safe)"],
                      onPress: options.onChangeTiktokMode("draftInbox"),
                      size: "sm",
                      variant: draft.tiktokMode === "draftInbox" ? "primary" : "secondary",
                    }),
                  ),
                  PealCallout(h, {
                    body: "Upload un-watermarked video. Direct posts are checked for public visibility after 5 min.",
                    title: "TikTok visibility check",
                    tone: "info",
                  }),
                ),
            ),
          ],
          title: "Format options",
        }),
    ),

    // Right column: live post preview, rules meter, zero-recompression media picker
    h.div.class("space-y-4 lg:col-span-5").children(
      PealCard(h, {
        action: [
          activePreviewPlatform !== null &&
            h.div
              .attrs({ "aria-label": "Preview connection", role: "group" })
              .class(
                "inline-flex flex-wrap gap-0.5 rounded-full bg-gray-100 p-0.5 dark:bg-obsidian-800",
              )
              .children(
                draft.platforms.map((platform) => {
                  const selected = platform === activePreviewPlatform;

                  return h.button
                    .key(`preview-tab-${platform}`)
                    .attrs({
                      "aria-label": `Preview ${socialPlatformMeta[platform].label}`,
                      "aria-pressed": selected ? "true" : "false",
                      type: "button",
                    })
                    .class(
                      cx(
                        "h-6 rounded-full px-2.5 text-[11px] font-medium transition-all cursor-pointer",
                        selected
                          ? "bg-white text-gray-950 shadow-2xs dark:bg-obsidian-900 dark:text-white"
                          : "text-gray-500 hover:text-gray-950 dark:text-obsidian-400 dark:hover:text-white",
                      ),
                    )
                    .on("click", options.onSelectPreviewPlatform(platform))
                    .children(socialPlatformMeta[platform].shortLabel);
                }),
              ),
        ],
        children: [
          activePreviewPlatform === null &&
            h.p
              .class("text-xs text-gray-500 dark:text-obsidian-400")
              .children("Select a connection to preview."),
          activePreviewPlatform !== null &&
            h.div
              .class(
                "rounded-2xl border border-gray-200 bg-gray-50/70 p-4 dark:border-obsidian-700 dark:bg-obsidian-950/70",
              )
              .children(
                h.div.class("flex items-center justify-between gap-2").children(
                  h.div.class("flex min-w-0 items-center gap-2.5").children(
                    h.span
                      .attr("aria-hidden", "true")
                      .class(
                        "flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#415eee] text-[11px] font-semibold text-white",
                      )
                      .children(initialsOf(previewConnection?.name ?? "Peal")),
                    h.div
                      .class("min-w-0")
                      .children(
                        h.p
                          .class("truncate text-xs font-semibold text-gray-950 dark:text-white")
                          .children(
                            previewConnection?.name ??
                              socialPlatformMeta[activePreviewPlatform].label,
                          ),
                        h.p
                          .class("truncate text-[11px] text-gray-500 dark:text-obsidian-400")
                          .children(
                            `${previewConnection?.handle ?? "@workspace"} · ${formatDateTimeInZone(draft.scheduledAt, options.timeZone, draft.scheduledAtLabel)}`,
                          ),
                      ),
                  ),
                  h.span
                    .class(
                      "inline-flex shrink-0 items-center gap-1 rounded-full border border-gray-200 bg-white px-2.5 py-0.5 text-[10px] font-medium text-gray-600 dark:border-obsidian-700 dark:bg-obsidian-800 dark:text-obsidian-300",
                    )
                    .children(
                      h.span
                        .attr("aria-hidden", "true")
                        .class(
                          `h-1.5 w-1.5 rounded-full ${socialPlatformMeta[activePreviewPlatform].dotClass}`,
                        ),
                      socialPlatformMeta[activePreviewPlatform].label,
                    ),
                ),
                h.p
                  .class(
                    "mt-3 whitespace-pre-wrap text-[13px] leading-relaxed text-gray-800 dark:text-obsidian-200",
                  )
                  .children(
                    previewText.trim().length > 0 ? previewText : "Start writing your post…",
                  ),
                selectedMedia.length > 0 &&
                  h.div
                    .class("mt-3 space-y-1.5")
                    .children(
                      selectedMedia.map((asset) =>
                        h.div
                          .key(`preview-media-${asset.id}`)
                          .class(
                            "flex items-center justify-between gap-2 rounded-xl border border-gray-200 bg-white px-3 py-2 text-[11px] dark:border-obsidian-700 dark:bg-obsidian-800",
                          )
                          .children(
                            h.span
                              .class("truncate font-medium text-gray-800 dark:text-obsidian-200")
                              .children(asset.filename),
                            h.span
                              .class(
                                "shrink-0 font-mono text-[10px] text-gray-500 dark:text-obsidian-400 tabular-nums",
                              )
                              .children(asset.dimensions),
                          ),
                      ),
                    ),
                previewShowsFirstComment &&
                  h.div
                    .class(
                      "mt-3 space-y-1 border-l-2 border-gray-200 pl-3 text-xs text-gray-600 dark:border-obsidian-700 dark:text-obsidian-300",
                    )
                    .children(
                      hasPerTargetFirstComments
                        ? firstCommentLines.map((line) =>
                            h.p.key(`preview-fc-${line.key}`).children(line.formatted),
                          )
                        : [
                            h.p
                              .key("preview-fc-heading")
                              .class("text-[10px] font-medium text-gray-500 dark:text-obsidian-400")
                              .children("First comment"),
                            h.p
                              .key("preview-fc-body")
                              .class("mt-0.5")
                              .children(firstCommentLines[0]?.text ?? draft.firstComment),
                          ],
                    ),
                previewShowsThread &&
                  h.div
                    .class(
                      "mt-3 border-l-2 border-[#415eee]/40 pl-3 text-xs text-gray-600 dark:border-[#415eee]/50 dark:text-obsidian-300",
                    )
                    .children(
                      h.p
                        .class("text-[10px] font-medium text-gray-500 dark:text-obsidian-400")
                        .children("Self-reply · 2/2"),
                      h.p.class("mt-0.5").children(previewFollowUp),
                    ),
              ),
        ],
        title: "Live preview",
      }),
      PealCard(h, {
        action: [
          PealBadge(h, {
            label: hasBlockingIssues ? formatCheckCountLabel(checkCount) : "Ready",
            tone: hasBlockingIssues ? "yellow" : "success",
          }),
        ],
        children: [
          h.div.class("space-y-3").children(
            platformValidations.length === 0 &&
              h.p.class("text-xs text-zinc-500").children("Select at least one connection."),
            platformValidations.map((entry) =>
              h.div
                .key(entry.platform)
                .class("space-y-1.5")
                .children(
                  PealMeter(h, {
                    key: `meter-${entry.platform}`,
                    label: `${socialPlatformMeta[entry.platform].label} (${entry.unit})`,
                    max: entry.maximum,
                    value: entry.length,
                    valueText: `${String(entry.length)} / ${String(entry.maximum)}`,
                  }),
                  entry.issues.length > 0 &&
                    h.ul
                      .class("space-y-0.5 text-xs text-red-600")
                      .children(
                        entry.issues.map((issue, idx) =>
                          h.li
                            .key(`${entry.platform}-issue-${String(idx)}`)
                            .children(`• ${issue.message}`),
                        ),
                      ),
                ),
            ),
          ),
        ],
        title: "Limits",
      }),
      PealCard(h, {
        children: [
          options.mediaAssets.length === 0 &&
            h.p
              .class("text-xs text-muted-foreground")
              .children("No media assets uploaded yet. Upload files in the Media library first."),
          options.mediaAssets.length > 0 &&
            h.div.class("space-y-2").children(
              options.mediaAssets.map((asset) => {
                const attached = draft.mediaIds.includes(asset.id);

                return h.button
                  .key(asset.id)
                  .attrs({
                    "aria-pressed": attached ? "true" : "false",
                    type: "button",
                  })
                  .class(
                    cx(
                      "flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs transition-colors cursor-pointer",
                      attached
                        ? "border-zinc-900/20 bg-zinc-50 text-zinc-950 dark:border-zinc-600 dark:bg-zinc-800/80 dark:text-zinc-50"
                        : "border-zinc-200/80 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-900",
                    ),
                  )
                  .on("click", options.onToggleMedia(asset.id))
                  .children(
                    h.div
                      .class("min-w-0")
                      .children(
                        h.p.class("truncate font-medium").children(asset.filename),
                        h.p
                          .class("text-[11px] text-zinc-500 dark:text-zinc-400")
                          .children(`${asset.contentType} · ${asset.dimensions}`),
                      ),
                    PealBadge(h, {
                      label: attached ? "Attached" : "Attach",
                      tone: attached ? "blue" : "neutral",
                    }),
                  );
              }),
            ),
        ],
        description: "Original quality · no re-compression",
        title: "Media",
      }),
    ),
  );
};
