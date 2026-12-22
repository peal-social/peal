import {
  PealBadge,
  PealButton,
  PealCallout,
  PealCard,
  PealEmptyState,
  PealInput,
  PealMarkSvg,
  socialPlatformMeta,
} from "@peal/ui/app";
import type { Html } from "effect/ui/html";
import type {
  SampleMediaAsset,
  SamplePost,
  SampleReviewDecision,
} from "../../state/WorkspaceData.ts";
import { formatFirstCommentLines } from "../publish/FirstCommentDisplay.ts";

export interface ExternalReviewPart {
  readonly mediaIds: readonly string[];
  readonly text: string;
}

export interface ExternalReviewMediaItem {
  readonly altText?: string | undefined;
  readonly contentType?: string | undefined;
  readonly dimensions?: string | undefined;
  readonly fileName?: string | undefined;
  readonly id: string;
  readonly publicUrl?: string | undefined;
}

interface ExternalReviewViewOptions<M> {
  readonly commentDrafts: Readonly<Record<string, string>>;
  readonly decisions: readonly SampleReviewDecision[];
  readonly error?: string | null;
  readonly loading?: boolean;
  readonly mediaAssets?: readonly SampleMediaAsset[];
  readonly onChangeComment: (postId: string, comment: string) => M;
  readonly onChangeReviewerName: (name: string) => M;
  readonly onRecordDecision: (postId: string, decision: "approved" | "changesRequested") => M;
  readonly postMediaById?: Readonly<Record<string, readonly ExternalReviewMediaItem[]>>;
  readonly postPartsById?: Readonly<Record<string, readonly ExternalReviewPart[]>>;
  readonly postXPartsById?: Readonly<Record<string, readonly ExternalReviewPart[]>>;
  readonly posts: readonly SamplePost[];
  readonly reviewerName: string;
  readonly submittingPostId?: string | null;
  readonly token: string;
  readonly workspaceName: string;
}

const decisionLabel: Readonly<Record<SampleReviewDecision["decision"], string>> = {
  approved: "Approved",
  changesRequested: "Changes requested",
  pending: "Awaiting review",
};

const decisionTone: Readonly<
  Record<SampleReviewDecision["decision"], "neutral" | "success" | "yellow">
> = {
  approved: "success",
  changesRequested: "yellow",
  pending: "neutral",
};

const resolveReviewParts = (
  post: SamplePost,
  explicitParts: readonly ExternalReviewPart[] | undefined,
): readonly ExternalReviewPart[] => {
  if (explicitParts !== undefined && explicitParts.length > 0) {
    return explicitParts;
  }

  const [second, ...trailing] = post.preservedParts?.tail ?? [];
  const parts: ExternalReviewPart[] = [{ mediaIds: [...post.mediaIds], text: post.text }];
  if (post.threadFollowUp.trim().length > 0) {
    parts.push({ mediaIds: [...(second?.mediaIds ?? [])], text: post.threadFollowUp });
  }
  for (const part of trailing) {
    parts.push({ mediaIds: [...part.mediaIds], text: part.text });
  }

  return parts;
};

const mediaKindLabel = (contentType: string | undefined): "image" | "video" | "other" => {
  const normalized = contentType?.toLowerCase() ?? "";
  if (normalized.startsWith("image/")) {
    return "image";
  }

  if (normalized.startsWith("video/")) {
    return "video";
  }

  return "other";
};

const formatAttachmentMeta = (resolved: ExternalReviewMediaItem | undefined): string | null => {
  if (resolved === undefined) {
    return null;
  }

  const parts: string[] = [];
  if (resolved.contentType !== undefined && resolved.contentType.length > 0) {
    parts.push(resolved.contentType);
  }
  if (
    resolved.dimensions !== undefined &&
    resolved.dimensions.length > 0 &&
    resolved.dimensions !== "Original"
  ) {
    parts.push(resolved.dimensions);
  }

  return parts.length > 0 ? parts.join(" · ") : null;
};

const renderAttachmentVisual = <M>(
  h: Html.H<M>,
  resolved: ExternalReviewMediaItem | undefined,
  alt: string,
) => {
  const publicUrl = resolved?.publicUrl;
  if (publicUrl === undefined || publicUrl.length === 0) {
    return false;
  }

  const kind = mediaKindLabel(resolved?.contentType);
  if (kind === "image") {
    return h.img
      .attrs({
        alt,
        loading: "lazy",
        src: publicUrl,
      })
      .class("max-h-64 w-full object-cover");
  }

  if (kind === "video") {
    return h.video
      .attrs({
        controls: "",
        playsinline: "",
        preload: "metadata",
        src: publicUrl,
      })
      .class("max-h-64 w-full bg-black object-contain");
  }

  return false;
};

const renderMediaAttachment = <M>(
  h: Html.H<M>,
  mediaId: string,
  resolved: ExternalReviewMediaItem | undefined,
  key: string,
) => {
  const title = resolved?.fileName ?? mediaId;
  const alt = resolved?.altText ?? title;
  const metaText = formatAttachmentMeta(resolved);
  const showAltSubtitle =
    resolved?.altText !== undefined && resolved.altText.length > 0 && resolved.altText !== title;

  return h.div
    .key(key)
    .class(
      "overflow-hidden rounded-xl border border-gray-200 bg-gray-50/80 dark:border-obsidian-700 dark:bg-obsidian-950/60",
    )
    .children(
      renderAttachmentVisual(h, resolved, alt),
      h.div
        .class("flex items-center justify-between gap-2 px-3 py-2 text-xs")
        .children(
          h.div
            .class("min-w-0")
            .children(
              h.p
                .class("truncate font-medium text-gray-800 dark:text-obsidian-100")
                .children(title),
              showAltSubtitle &&
                h.p
                  .class("truncate text-[11px] text-gray-500 dark:text-obsidian-400")
                  .children(alt),
            ),
          metaText !== null &&
            h.span
              .class(
                "shrink-0 font-mono text-[11px] tabular-nums text-gray-500 dark:text-obsidian-400",
              )
              .children(metaText),
        ),
    );
};

const isBlankPart = (part: ExternalReviewPart): boolean =>
  part.text.trim().length === 0 && part.mediaIds.length === 0;

const isSamePart = (left: ExternalReviewPart, right: ExternalReviewPart | undefined): boolean =>
  right !== undefined &&
  left.text.trim() === right.text.trim() &&
  left.mediaIds.length === right.mediaIds.length &&
  left.mediaIds.every((id, idx) => id === right.mediaIds[idx]);

/** Rebuilds the X thread for posts that only carry the composer's two override fields. */
const composerXParts = (
  post: SamplePost,
  shared: readonly ExternalReviewPart[],
): readonly ExternalReviewPart[] => {
  const followUp = post.xThreadFollowUpOverride?.trim() ?? "";
  const replies =
    followUp.length > 0
      ? [{ mediaIds: shared[1]?.mediaIds ?? [], text: followUp }, ...shared.slice(2)]
      : shared.slice(1);

  return [
    {
      mediaIds: shared[0]?.mediaIds ?? [],
      text: post.xOverrideText.trim() || (shared[0]?.text ?? post.text),
    },
    ...(post.xReplyRemoved === true ? [] : replies),
  ];
};

const omittedXPartsLabel = (xPartCount: number, omittedCount: number): string => {
  if (xPartCount === 0) {
    return "Post content omitted on X";
  }
  if (omittedCount === 1) {
    return "Self-reply omitted on X";
  }

  return `${String(omittedCount)} self-replies omitted on X`;
};

const renderPostXOverride = <M>(
  h: Html.H<M>,
  post: SamplePost,
  sharedParts: readonly ExternalReviewPart[],
  explicitXParts: readonly ExternalReviewPart[] | undefined,
  renderMedia: (mediaId: string, key: string) => ReturnType<typeof renderMediaAttachment<M>>,
) => {
  const shared = sharedParts.filter((part) => !isBlankPart(part));
  const xParts = (explicitXParts ?? composerXParts(post, shared)).filter(
    (part) => !isBlankPart(part),
  );
  const omittedCount = Math.max(0, shared.length - xParts.length);
  if (omittedCount === 0 && xParts.every((part, idx) => isSamePart(part, shared[idx]))) {
    return false;
  }

  return h.div
    .class(
      "space-y-1 rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 text-xs dark:border-obsidian-700 dark:bg-obsidian-800",
    )
    .children(
      h.p.class("font-medium text-gray-700 dark:text-obsidian-200").children("X override"),
      ...xParts.map((part, idx) => {
        const sharedMediaIds = shared[idx]?.mediaIds ?? [];
        const mediaOmittedOnX = sharedMediaIds.length > 0 && part.mediaIds.length === 0;
        const mediaUnchanged = isSamePart(part, { ...part, mediaIds: sharedMediaIds });

        return h.div
          .key(`rev-${post.id}-x-part-${String(idx)}`)
          .class(idx > 0 ? "space-y-1 border-l-2 border-[#415eee]/40 pl-2" : "space-y-1")
          .children(
            h.p
              .class("whitespace-pre-wrap text-gray-600 dark:text-obsidian-300")
              .children(part.text),
            mediaOmittedOnX &&
              h.p
                .class("italic text-gray-500 dark:text-obsidian-400")
                .children("Media omitted on X"),
            ...(mediaUnchanged
              ? []
              : part.mediaIds.map((mediaId, mediaIdx) =>
                  renderMedia(
                    mediaId,
                    `rev-${post.id}-x-part-${String(idx)}-media-${String(mediaIdx)}`,
                  ),
                )),
          );
      }),
      omittedCount > 0 &&
        h.p
          .class("border-l-2 border-amber-400/60 pl-2 italic text-gray-600 dark:text-obsidian-300")
          .children(omittedXPartsLabel(xParts.length, omittedCount)),
    );
};

/**
 * Zero-login mobile-first `/review/:token` weekly batch approval view.
 * Agency clients can inspect every thread part and attached media item,
 * then approve or request changes from any phone with zero Peal signup.
 */
export const ExternalReviewView = <M>(h: Html.H<M>, options: ExternalReviewViewOptions<M>) => {
  const reviewPosts = options.posts.filter(
    (post) =>
      post.status === "inReview" ||
      options.decisions.some((decision) => decision.postId === post.id),
  );
  const approvedCount = reviewPosts.filter(
    (post) => options.decisions.find((d) => d.postId === post.id)?.decision === "approved",
  ).length;
  const totalCount = reviewPosts.length;
  const nameValid = options.reviewerName.trim().length > 0;
  const isLoading = options.loading === true;
  const hasError = options.error !== undefined && options.error !== null;
  const workspaceMediaById = new Map<string, ExternalReviewMediaItem>(
    (options.mediaAssets ?? []).map((asset) => [
      asset.id,
      {
        altText: asset.altText,
        contentType: asset.contentType,
        dimensions: asset.dimensions,
        fileName: asset.filename,
        id: asset.id,
        publicUrl: asset.publicUrl,
      },
    ]),
  );

  return h.main
    .class("min-h-screen bg-gray-100 px-4 py-8 dark:bg-obsidian-950 dark:text-white")
    .children(
      h.div.class("mx-auto max-w-2xl space-y-5").children(
        h.header
          .class(
            "flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-gray-200 bg-white px-5 py-4 shadow-xs dark:border-obsidian-700 dark:bg-obsidian-900 dark:shadow-none",
          )
          .children(
            h.div
              .class("flex items-center gap-2.5")
              .children(
                PealMarkSvg(h, { idPrefix: "review-header", size: 26 }),
                h.div.children(
                  h.h1
                    .class("text-sm font-medium tracking-[-0.01em] text-gray-950 dark:text-white")
                    .children(`${options.workspaceName} — Review`),
                  h.p.class("text-xs text-gray-500 dark:text-obsidian-500").children(options.token),
                ),
              ),
            h.div.class("flex items-center gap-2").children(
              PealBadge(h, {
                label: `${String(approvedCount)} / ${String(totalCount)} approved`,
                tone: approvedCount === totalCount && totalCount > 0 ? "success" : "lavender",
              }),
            ),
          ),
        isLoading &&
          PealCard(h, {
            children: [
              h.p
                .class("text-xs text-muted-foreground")
                .children("Loading review batch from server…"),
            ],
            title: "Loading review link",
          }),
        !isLoading &&
          hasError &&
          PealCallout(h, {
            body: options.error,
            title: "Review link unavailable",
            tone: "danger",
          }),
        !isLoading &&
          !hasError &&
          h.div.class("space-y-5").children(
            PealCard(h, {
              children: [
                PealInput(h, {
                  id: "reviewer-display-name",
                  label: "Your name",
                  onInput: options.onChangeReviewerName,
                  placeholder: "Dana Sterling",
                  value: options.reviewerName,
                }),
              ],
              title: "Reviewer",
            }),
            !nameValid &&
              PealCallout(h, {
                body: "Add your name above to approve or request changes.",
                title: "Name required",
                tone: "info",
              }),
            reviewPosts.length === 0 &&
              PealEmptyState(h, {
                description: "This review batch has no posts awaiting review.",
                title: "No posts in batch",
                variant: "review",
              }),
            reviewPosts.length > 0 &&
              h.div.class("space-y-4").children(
                reviewPosts.map((post) => {
                  const decision = options.decisions.find((d) => d.postId === post.id);
                  const currentStatus = decision?.decision ?? "pending";
                  const commentDraft = options.commentDrafts[post.id] ?? decision?.comment ?? "";
                  const isBusy = options.submittingPostId === post.id;
                  const parts = resolveReviewParts(post, options.postPartsById?.[post.id]);
                  const postMediaLookup = new Map<string, ExternalReviewMediaItem>(
                    (options.postMediaById?.[post.id] ?? []).map((item) => [item.id, item]),
                  );

                  return PealCard(h, {
                    action: [
                      PealBadge(h, {
                        label: decisionLabel[currentStatus],
                        tone: decisionTone[currentStatus],
                      }),
                    ],
                    children: [
                      h.div.class("space-y-3").children(
                        h.div.class("flex flex-wrap gap-1.5").children(
                          post.platforms.map((platform) =>
                            h.span
                              .key(`rev-${post.id}-${platform}`)
                              .class(
                                `inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium ${socialPlatformMeta[platform].badgeClass}`,
                              )
                              .children(
                                h.span.class(
                                  `h-1.5 w-1.5 rounded-full ${socialPlatformMeta[platform].dotClass}`,
                                ),
                                socialPlatformMeta[platform].label,
                              ),
                          ),
                        ),
                        ...parts.map((part, partIdx) => {
                          const isReplyPart = partIdx > 0;

                          return h.div
                            .key(`rev-${post.id}-part-${String(partIdx)}`)
                            .class(
                              isReplyPart
                                ? "space-y-2 border-l-2 border-[#415eee]/40 pl-3 dark:border-[#415eee]/50"
                                : "space-y-2",
                            )
                            .children(
                              isReplyPart &&
                                h.p
                                  .class(
                                    "text-[11px] font-medium text-gray-500 dark:text-obsidian-400",
                                  )
                                  .children(
                                    `Self-reply · ${String(partIdx + 1)}/${String(parts.length)}`,
                                  ),
                              h.p
                                .class(
                                  "whitespace-pre-wrap text-[13px] leading-relaxed text-gray-800 dark:text-obsidian-200",
                                )
                                .children(part.text),
                              part.mediaIds.length > 0 &&
                                h.div
                                  .class("space-y-2")
                                  .children(
                                    part.mediaIds.map((mediaId, mediaIdx) =>
                                      renderMediaAttachment(
                                        h,
                                        mediaId,
                                        postMediaLookup.get(mediaId) ??
                                          workspaceMediaById.get(mediaId),
                                        `rev-${post.id}-part-${String(partIdx)}-media-${String(mediaIdx)}-${mediaId}`,
                                      ),
                                    ),
                                  ),
                            );
                        }),
                        renderPostXOverride(
                          h,
                          post,
                          parts,
                          options.postXPartsById?.[post.id],
                          (mediaId, key) =>
                            renderMediaAttachment(
                              h,
                              mediaId,
                              postMediaLookup.get(mediaId) ?? workspaceMediaById.get(mediaId),
                              key,
                            ),
                        ),
                        (() => {
                          const commentLines = formatFirstCommentLines({
                            firstComment: post.firstComment,
                            platforms: post.platforms,
                            targetFirstComments: post.targetFirstComments,
                            targetIdByKey: post.targetIdByKey,
                          });
                          if (commentLines.length === 0) {
                            return null;
                          }

                          return h.div
                            .class(
                              "space-y-1 rounded-xl bg-gray-50 px-3 py-2 text-xs text-gray-600 break-words dark:bg-obsidian-800 dark:text-obsidian-300",
                            )
                            .children(
                              commentLines.map((line) =>
                                h.p.key(`rev-fc-${post.id}-${line.key}`).children(line.formatted),
                              ),
                            );
                        })(),
                        PealInput(h, {
                          id: `review-note-${post.id}`,
                          label: "Comment",
                          onInput: (value) => options.onChangeComment(post.id, value),
                          placeholder: "Optional feedback...",
                          value: commentDraft,
                        }),
                        decision !== undefined &&
                          decision.reviewerName !== null &&
                          h.p
                            .class("text-xs text-emerald-700 dark:text-emerald-400")
                            .children(
                              `Recorded by ${decision.reviewerName}${decision.decidedAt !== null ? ` · ${decision.decidedAt}` : ""}: ${decisionLabel[decision.decision]}${decision.comment.length > 0 ? ` — "${decision.comment}"` : ""}`,
                            ),
                        h.div.class("flex flex-wrap items-center justify-end gap-2 pt-1").children(
                          PealButton(h, {
                            children: [isBusy ? "Saving…" : "Request changes"],
                            disabled: !nameValid || isBusy,
                            focusableWhenDisabled: true,
                            onPress: options.onRecordDecision(post.id, "changesRequested"),
                            size: "sm",
                            variant: "secondary",
                          }),
                          PealButton(h, {
                            children: [isBusy ? "Saving…" : "Approve"],
                            disabled: !nameValid || isBusy,
                            focusableWhenDisabled: true,
                            onPress: options.onRecordDecision(post.id, "approved"),
                            size: "sm",
                            variant: "primary",
                          }),
                        ),
                      ),
                    ],
                    description: post.scheduledAtLabel,
                    key: post.id,
                    title: post.title,
                  });
                }),
              ),
          ),
      ),
    );
};
