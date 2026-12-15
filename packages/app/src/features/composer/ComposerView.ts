import type { SocialPlatform } from "@peal/shared/Platforms";
import { allSocialPlatforms } from "@peal/shared/Platforms";
import {
  hasXLink,
  measureText,
  platformRules,
  validatePostPart,
  xLinksIn,
} from "@peal/shared/PostText";
import { xApiCostCents } from "@peal/shared/Pricing";
import {
  cx,
  formatUsdCents,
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
import type { SampleConnection, SampleMediaAsset, SamplePost } from "../../state/WorkspaceData.ts";

export const ComposerDraft = Schema.Struct({
  dayOfWeek: Schema.Literals(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]),
  editingPostId: Schema.NullOr(Schema.String),
  firstComment: Schema.String,
  instagramFormat: Schema.Literals(["feed", "reel", "story"]),
  mediaIds: Schema.Array(Schema.String),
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
  scheduledAtLabel: Schema.String,
  text: Schema.String,
  threadFollowUp: Schema.String,
  tiktokMode: Schema.Literals(["directPost", "draftInbox"]),
  title: Schema.String,
  xLinkCapConfirmed: Schema.Boolean,
  xOverrideText: Schema.String,
});
export type ComposerDraft = typeof ComposerDraft.Type;

export const makeDefaultComposerDraft = (): ComposerDraft => ({
  dayOfWeek: "Thu",
  editingPostId: null,
  firstComment: "",
  instagramFormat: "feed",
  mediaIds: ["med_img_03"],
  platforms: ["linkedin", "x", "bluesky"],
  scheduledAtLabel: "Thu Dec 18 · 10:00 AM EST",
  text: "Shipping Peal V2 with native Effect 4 publishing, zero-recompression uploads, and human-approved Ads Change Sheets.",
  threadFollowUp: "",
  tiktokMode: "directPost",
  title: "Peal V2 Launch Announcement",
  xLinkCapConfirmed: false,
  xOverrideText: "",
});

export interface ComposerViewOptions<M> {
  readonly connections: readonly SampleConnection[];
  readonly draft: ComposerDraft;
  readonly mediaAssets: readonly SampleMediaAsset[];
  readonly onChangeDay: (day: SamplePost["dayOfWeek"]) => M;
  readonly onChangeFirstComment: (value: string) => M;
  readonly onChangeInstagramFormat: (format: "feed" | "reel" | "story") => M;
  readonly onChangeScheduledAt: (value: string) => M;
  readonly onChangeText: (value: string) => M;
  readonly onChangeThreadFollowUp: (value: string) => M;
  readonly onChangeTiktokMode: (mode: "directPost" | "draftInbox") => M;
  readonly onChangeTitle: (value: string) => M;
  readonly onChangeXOverride: (value: string) => M;
  readonly onMoveXLinkToReply: M;
  readonly onSaveDraft: M;
  readonly onSchedulePost: M;
  readonly onSelectPreviewPlatform: (platform: SocialPlatform) => M;
  readonly onSubmitForReview: M;
  readonly onToggleMedia: (mediaId: string) => M;
  readonly onTogglePlatform: (platform: SocialPlatform) => M;
  readonly onToggleXLinkCapConfirmed: (confirmed: boolean) => M;
  readonly previewPlatform: SocialPlatform | null;
  readonly savedNotice: string | null;
}

const instagramFormatLabels: Readonly<Record<"feed" | "reel" | "story", string>> = {
  feed: "Feed / Carousel",
  reel: "Reel",
  story: "Story (Photo / Video)",
};

const textForPlatform = (draft: ComposerDraft, platform: SocialPlatform): string =>
  platform === "x" && draft.xOverrideText.trim().length > 0 ? draft.xOverrideText : draft.text;

/**
 * Full 8-platform social Composer with live `@peal/shared/PostText` measurement,
 * live X API `$0.20` link-post guardrail, IG Story/Reel/Feed format, TikTok Direct/Draft mode,
 * first comments, threads, and zero-recompression media picker.
 */
export const ComposerView = <M>(h: Html.H<M>, options: ComposerViewOptions<M>) => {
  const { draft } = options;
  const selectedMedia = options.mediaAssets.filter((asset) => draft.mediaIds.includes(asset.id));
  const xSelected = draft.platforms.includes("x");
  const xEffectiveText = textForPlatform(draft, "x");
  const xDetectedLinks = xSelected ? xLinksIn(xEffectiveText) : [];
  const xHasLink = xSelected && hasXLink(xEffectiveText);
  const xLinkBlocked = xHasLink && !draft.xLinkCapConfirmed;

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
    const issues = validatePostPart(
      platform,
      text,
      selectedMedia.map((asset) => ({
        altText: asset.altText,
        byteSize: asset.byteSize,
        contentType: asset.contentType,
      })),
      targetOptions,
    );

    return {
      issues,
      length,
      maximum,
      platform,
      unit: primaryLimit?.unit ?? "codePoints",
    };
  });

  const hasBlockingIssues =
    draft.platforms.length === 0 ||
    xLinkBlocked ||
    platformValidations.some((entry) => entry.issues.length > 0);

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
  const previewShowsFirstComment =
    draft.firstComment.trim().length > 0 &&
    (activePreviewPlatform === "linkedin" ||
      activePreviewPlatform === "instagram" ||
      activePreviewPlatform === "facebook" ||
      activePreviewPlatform === "youtube");
  const previewShowsThread =
    draft.threadFollowUp.trim().length > 0 &&
    (activePreviewPlatform === "x" || activePreviewPlatform === "bluesky");
  const issueCount = platformValidations.reduce((sum, entry) => sum + entry.issues.length, 0);

  return h.div.class("grid grid-cols-1 gap-5 lg:grid-cols-12").children(
    // Left column: editor & platform controls
    h.div.class("space-y-4 lg:col-span-7").children(
      options.savedNotice !== null &&
        PealCallout(h, {
          body: options.savedNotice,
          title: "Saved",
          tone: "success",
        }),
      PealCard(h, {
        children: [
          h.div.class("space-y-4").children(
            h.div.class("space-y-2").children(
              h.span
                .class("block text-xs font-medium text-zinc-700 dark:text-zinc-300")
                .children("Connections"),
              h.div.class("flex flex-wrap gap-1.5").children(
                allSocialPlatforms.map((platform) => {
                  const selected = draft.platforms.includes(platform);

                  return h.button
                    .key(platform)
                    .attrs({
                      "aria-pressed": selected ? "true" : "false",
                      type: "button",
                    })
                    .class(
                      cx(
                        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer",
                        selected
                          ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950"
                          : "border-zinc-200/90 bg-white text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-50",
                      ),
                    )
                    .on("click", options.onTogglePlatform(platform))
                    .children(
                      h.span.class(
                        cx(
                          "h-1.5 w-1.5 rounded-full",
                          selected &&
                            (platform === "x" || platform === "tiktok" || platform === "threads")
                            ? "bg-white/85 dark:bg-zinc-900"
                            : socialPlatformMeta[platform].dotClass,
                        ),
                      ),
                      socialPlatformMeta[platform].label,
                    );
                }),
              ),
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
              placeholder: "Write once, tailor per connection...",
              rows: 5,
              value: draft.text,
            }),
            xHasLink &&
              PealCallout(h, {
                action: [
                  PealButton(h, {
                    children: ["Move link to self-reply"],
                    onPress: options.onMoveXLinkToReply,
                    size: "sm",
                    variant: "yellow",
                  }),
                ],
                body: `X charges ${formatUsdCents(xApiCostCents.linkPost, { showZeroDecimals: true })} for API link posts (${xDetectedLinks[0]?.url ?? ""}). Move the link to a self-reply or confirm below.`,
                title: "X link surcharge ($0.20)",
                tone: "warning",
              }),
            xHasLink &&
              PealSwitch(h, {
                checked: draft.xLinkCapConfirmed,
                label: "Confirm $0.20 X link-post cost",
                name: "x-link-cap-confirm",
                onToggle: options.onToggleXLinkCapConfirmed,
              }),
            xSelected &&
              PealTextarea(h, {
                id: "composer-x-override",
                label: "X override",
                onInput: options.onChangeXOverride,
                placeholder: "Optional shorter hook for X...",
                rows: 2,
                value: draft.xOverrideText,
              }),
            supportsFirstComment &&
              PealInput(h, {
                id: "composer-first-comment",
                label: "First comment",
                onInput: options.onChangeFirstComment,
                placeholder: "Auto-posted as the first comment...",
                value: draft.firstComment,
              }),
            supportsThread &&
              PealTextarea(h, {
                id: "composer-thread-followup",
                label: "Self-reply (2/2)",
                onInput: options.onChangeThreadFollowUp,
                placeholder: "Add links or follow-up details...",
                rows: 2,
                value: draft.threadFollowUp,
              }),
          ),
        ],
        title: draft.editingPostId === null ? "New post" : "Edit post",
      }),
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

    // Right column: live post preview, rules meter, media picker, schedule actions
    h.div.class("space-y-4 lg:col-span-5").children(
      PealCard(h, {
        action: [
          activePreviewPlatform !== null &&
            h.div
              .attrs({ "aria-label": "Preview connection", role: "group" })
              .class(
                "inline-flex flex-wrap gap-0.5 rounded-lg bg-zinc-100/90 p-0.5 dark:bg-zinc-800/80",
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
                        "h-6 rounded-md px-2 text-[11px] font-medium transition-all cursor-pointer",
                        selected
                          ? "bg-white text-zinc-950 shadow-2xs dark:bg-zinc-950 dark:text-zinc-50"
                          : "text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100",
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
              .class("text-xs text-zinc-500 dark:text-zinc-400")
              .children("Select a connection to preview."),
          activePreviewPlatform !== null &&
            h.div
              .class(
                "rounded-xl border border-zinc-200/80 bg-zinc-50/40 p-3.5 dark:border-zinc-800 dark:bg-zinc-950/60",
              )
              .children(
                h.div.class("flex items-center justify-between gap-2").children(
                  h.div.class("flex min-w-0 items-center gap-2.5").children(
                    h.span
                      .attr("aria-hidden", "true")
                      .class(
                        "flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-zinc-900 text-[11px] font-semibold text-white dark:bg-zinc-100 dark:text-zinc-950",
                      )
                      .children((previewConnection?.name ?? "Peal").slice(0, 2).toUpperCase()),
                    h.div
                      .class("min-w-0")
                      .children(
                        h.p
                          .class("truncate text-xs font-semibold text-zinc-950 dark:text-zinc-50")
                          .children(
                            previewConnection?.name ??
                              socialPlatformMeta[activePreviewPlatform].label,
                          ),
                        h.p
                          .class("truncate text-[11px] text-zinc-500 dark:text-zinc-400")
                          .children(
                            `${previewConnection?.handle ?? "@workspace"} · ${draft.scheduledAtLabel}`,
                          ),
                      ),
                  ),
                  h.span
                    .class(
                      "inline-flex shrink-0 items-center gap-1 rounded-md border border-zinc-200/80 bg-white px-2 py-0.5 text-[10px] font-medium text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300",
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
                    "mt-3 whitespace-pre-wrap text-[13px] leading-relaxed text-zinc-800 dark:text-zinc-200",
                  )
                  .children(
                    previewText.trim().length > 0 ? previewText : "Start writing your post...",
                  ),
                selectedMedia.length > 0 &&
                  h.div
                    .class("mt-3 space-y-1.5")
                    .children(
                      selectedMedia.map((asset) =>
                        h.div
                          .key(`preview-media-${asset.id}`)
                          .class(
                            "flex items-center justify-between gap-2 rounded-lg border border-zinc-200/80 bg-white px-2.5 py-2 text-[11px] dark:border-zinc-800 dark:bg-zinc-900",
                          )
                          .children(
                            h.span
                              .class("truncate font-medium text-zinc-800 dark:text-zinc-200")
                              .children(asset.filename),
                            h.span
                              .class(
                                "shrink-0 font-mono text-[10px] text-zinc-500 dark:text-zinc-400 tabular-nums",
                              )
                              .children(asset.dimensions),
                          ),
                      ),
                    ),
                previewShowsFirstComment &&
                  h.div
                    .class(
                      "mt-3 border-l-2 border-zinc-200 pl-3 text-xs text-zinc-600 dark:border-zinc-700 dark:text-zinc-300",
                    )
                    .children(
                      h.p
                        .class("text-[10px] font-medium text-zinc-500 dark:text-zinc-400")
                        .children("First comment"),
                      h.p.class("mt-0.5").children(draft.firstComment),
                    ),
                previewShowsThread &&
                  h.div
                    .class(
                      "mt-3 border-l-2 border-zinc-900/20 pl-3 text-xs text-zinc-600 dark:border-zinc-500/40 dark:text-zinc-300",
                    )
                    .children(
                      h.p
                        .class("text-[10px] font-medium text-zinc-500 dark:text-zinc-400")
                        .children("Self-reply · 2/2"),
                      h.p.class("mt-0.5").children(draft.threadFollowUp),
                    ),
              ),
        ],
        title: "Live preview",
      }),
      PealCard(h, {
        action: [
          PealBadge(h, {
            label: hasBlockingIssues
              ? `${String(Math.max(1, issueCount + (xLinkBlocked ? 1 : 0)))} check`
              : "Ready",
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
      PealCard(h, {
        children: [
          h.div.class("space-y-3").children(
            h.div
              .attrs({ "aria-label": "Schedule day of week", role: "group" })
              .class(
                "inline-flex flex-wrap gap-0.5 rounded-lg bg-zinc-100/90 p-0.5 dark:bg-zinc-800/80",
              )
              .children(
                (["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const).map((day) => {
                  const active = draft.dayOfWeek === day;

                  return h.button
                    .key(`day-${day}`)
                    .attrs({ "aria-pressed": active ? "true" : "false", type: "button" })
                    .class(
                      cx(
                        "h-7 rounded-md px-2.5 text-xs font-medium transition-all cursor-pointer",
                        active
                          ? "bg-white text-zinc-950 shadow-2xs dark:bg-zinc-950 dark:text-zinc-50"
                          : "text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100",
                      ),
                    )
                    .on("click", options.onChangeDay(day))
                    .children(day);
                }),
              ),
            PealInput(h, {
              id: "composer-schedule-label",
              label: "Time (America/New_York)",
              onInput: options.onChangeScheduledAt,
              value: draft.scheduledAtLabel,
            }),
            h.div.class("flex flex-wrap items-center gap-2 pt-1").children(
              PealButton(h, {
                children: ["Schedule"],
                disabled: hasBlockingIssues,
                focusableWhenDisabled: true,
                onPress: options.onSchedulePost,
                variant: "primary",
              }),
              PealButton(h, {
                children: ["Send for review"],
                disabled: hasBlockingIssues,
                focusableWhenDisabled: true,
                onPress: options.onSubmitForReview,
                variant: "lavender",
              }),
              PealButton(h, {
                children: ["Save draft"],
                onPress: options.onSaveDraft,
                variant: "secondary",
              }),
            ),
          ),
        ],
        title: "Schedule",
      }),
    ),
  );
};
