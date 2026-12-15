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
import type { SampleMediaAsset, SamplePost } from "../../state/WorkspaceData.ts";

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
  readonly onSubmitForReview: M;
  readonly onToggleMedia: (mediaId: string) => M;
  readonly onTogglePlatform: (platform: SocialPlatform) => M;
  readonly onToggleXLinkCapConfirmed: (confirmed: boolean) => M;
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

  return h.div.class("grid grid-cols-1 gap-5 lg:grid-cols-12").children(
    // Left column: editor & platform controls
    h.div.class("space-y-4 lg:col-span-7").children(
      options.savedNotice !== null &&
        PealCallout(h, {
          body: options.savedNotice,
          title: "Post saved to workspace",
          tone: "success",
        }),
      PealCard(h, {
        children: [
          h.div.class("space-y-4").children(
            h.div.class("space-y-2").children(
              h.span
                .class("block text-xs font-medium text-neutral-800")
                .children("Target channels (8 supported networks)"),
              h.div.class("flex flex-wrap gap-2").children(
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
                        "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors cursor-pointer",
                        selected
                          ? "border-[#415eee] bg-[#eef1fe] text-[#2840bd]"
                          : "border-neutral-200 bg-white text-neutral-600 hover:bg-neutral-50",
                      ),
                    )
                    .on("click", options.onTogglePlatform(platform))
                    .children(
                      h.span.class(
                        `h-1.5 w-1.5 rounded-full ${socialPlatformMeta[platform].dotClass}`,
                      ),
                      socialPlatformMeta[platform].label,
                    );
                }),
              ),
            ),
            PealInput(h, {
              id: "composer-title",
              label: "Internal post title",
              onInput: options.onChangeTitle,
              placeholder: "e.g., Q4 Benchmark Carousel",
              value: draft.title,
            }),
            PealTextarea(h, {
              hint: "Measured live against every selected network's exact rules (weighted chars on X, graphemes on Bluesky, UTF-8 bytes on YouTube).",
              id: "composer-body",
              label: "Post copy",
              onInput: options.onChangeText,
              placeholder: "Write once, tailor per channel...",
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
                body: `Detected ${String(xDetectedLinks.length)} link (${xDetectedLinks[0]?.url ?? ""}) in X copy. X charges ${formatUsdCents(xApiCostCents.linkPost, { showZeroDecimals: true })} per link post via API — move the link to a self-reply or explicitly confirm the $0.20 at-cost cap below.`,
                title: "X API link-post surcharge guardrail ($0.20)",
                tone: "warning",
              }),
            xHasLink &&
              PealSwitch(h, {
                checked: draft.xLinkCapConfirmed,
                description:
                  "Explicitly authorize the $0.20 X API link-post surcharge under your monthly X cap.",
                label: "Confirm $0.20 X link-post cost",
                name: "x-link-cap-confirm",
                onToggle: options.onToggleXLinkCapConfirmed,
              }),
            xSelected &&
              PealTextarea(h, {
                hint: "Leave blank to reuse the main post copy on X.",
                id: "composer-x-override",
                label: "X channel override (optional)",
                onInput: options.onChangeXOverride,
                placeholder: "Shorter X-specific hook without an inline link...",
                rows: 2,
                value: draft.xOverrideText,
              }),
            supportsFirstComment &&
              PealInput(h, {
                hint: "Published automatically as the first comment on LinkedIn, Instagram, Facebook, or YouTube.",
                id: "composer-first-comment",
                label: "First comment",
                onInput: options.onChangeFirstComment,
                placeholder: "Drop links, hashtags, or references in the first comment...",
                value: draft.firstComment,
              }),
            supportsThread &&
              PealTextarea(h, {
                hint: "Posted immediately as a chained self-reply on X and Bluesky.",
                id: "composer-thread-followup",
                label: "Thread follow-up part (2/2)",
                onInput: options.onChangeThreadFollowUp,
                placeholder: "2/ Add your link or deeper technical breakdown here...",
                rows: 2,
                value: draft.threadFollowUp,
              }),
          ),
        ],
        description:
          draft.editingPostId === null
            ? "Create a new multi-channel post"
            : `Editing ${draft.editingPostId}`,
        title: "Multi-channel Composer",
      }),
      (instagramSelected || tiktokSelected) &&
        PealCard(h, {
          children: [
            h.div.class("space-y-4").children(
              instagramSelected &&
                h.div.class("space-y-2").children(
                  h.span
                    .class("block text-xs font-medium text-neutral-800")
                    .children("Instagram format (Feed · Reels · Stories photo/video)"),
                  h.div.class("flex flex-wrap gap-2").children(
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
                    .class("block text-xs font-medium text-neutral-800")
                    .children(
                      "TikTok delivery mode (5-minute live visibility verification enabled)",
                    ),
                  h.div.class("flex flex-wrap gap-2").children(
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
                    body: "Upload clean, un-watermarked original MP4/MOV assets. Peal checks public visibility 5 minutes after Direct Post and alerts if TikTok holds the video in private quarantine.",
                    title: "TikTok watermark & quarantine protection",
                    tone: "info",
                  }),
                ),
            ),
          ],
          description: "Native format controls for short-form video and Stories",
          title: "Platform-specific delivery",
        }),
    ),

    // Right column: media picker, live rules meter, schedule actions
    h.div.class("space-y-4 lg:col-span-5").children(
      PealCard(h, {
        children: [
          h.div.class("space-y-3").children(
            platformValidations.length === 0 &&
              h.p
                .class("text-xs text-neutral-500")
                .children("Select at least one social platform to run live pre-flight checks."),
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
        description: "Validated live with @peal/shared/PostText before enqueueing",
        title: "Pre-flight limits & safety",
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
                      ? "border-[#415eee] bg-[#eef1fe]/60 text-neutral-950"
                      : "border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50",
                  ),
                )
                .on("click", options.onToggleMedia(asset.id))
                .children(
                  h.div
                    .class("min-w-0")
                    .children(
                      h.p.class("truncate font-medium").children(asset.filename),
                      h.p
                        .class("text-[11px] text-neutral-500")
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
        description: "Original bytes uploaded directly via SigV4 — zero cloud re-compression",
        title: "Media attachments",
      }),
      PealCard(h, {
        children: [
          h.div.class("space-y-3").children(
            h.div.class("flex flex-wrap gap-1.5").children(
              (["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const).map((day) =>
                PealButton(h, {
                  children: [day],
                  onPress: options.onChangeDay(day),
                  size: "sm",
                  variant: draft.dayOfWeek === day ? "primary" : "secondary",
                }),
              ),
            ),
            PealInput(h, {
              id: "composer-schedule-label",
              label: "Publish time (America/New_York)",
              onInput: options.onChangeScheduledAt,
              value: draft.scheduledAtLabel,
            }),
            h.div.class("flex flex-wrap items-center gap-2 pt-1").children(
              PealButton(h, {
                children: ["Schedule post"],
                disabled: hasBlockingIssues,
                focusableWhenDisabled: true,
                onPress: options.onSchedulePost,
                variant: "primary",
              }),
              PealButton(h, {
                children: ["Submit for review"],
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
        title: "Schedule & approvals",
      }),
    ),
  );
};
