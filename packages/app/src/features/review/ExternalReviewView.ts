import {
  PealBadge,
  PealButton,
  PealCallout,
  PealCard,
  PealEmptyState,
  PealInput,
  PealMarkSvg,
  PealPlatformLabel,
  PealTextarea,
} from "@peal/ui/app";
import type { Html } from "effect/ui/html";
import type { ReviewPart, ReviewTarget } from "../../state/ReviewContent.ts";
import type {
  SampleMediaAsset,
  SamplePost,
  SampleReviewDecision,
} from "../../state/WorkspaceData.ts";
import { formatFirstCommentLines } from "../publish/FirstCommentDisplay.ts";
import type { ReviewMediaItem } from "./PostVersions.ts";
import { missingReviewMedia, renderPostVersions } from "./PostVersions.ts";

interface ExternalReviewViewOptions<M> {
  readonly commentDrafts: Readonly<Record<string, string>>;
  readonly decisions: readonly SampleReviewDecision[];
  readonly error?: string | null;
  readonly loading?: boolean;
  readonly mediaAssets?: readonly SampleMediaAsset[];
  readonly onChangeComment: (postId: string, comment: string) => M;
  readonly onChangeReviewerName: (name: string) => M;
  readonly onRecordDecision: (postId: string, decision: "approved" | "changesRequested") => M;
  readonly postMediaById?: Readonly<Record<string, readonly ReviewMediaItem[]>>;
  readonly postPartsById?: Readonly<Record<string, readonly ReviewPart[]>>;
  /** What each account publishes, as the server returned it. */
  readonly postTargetsById?: Readonly<Record<string, readonly ReviewTarget[]>>;
  readonly postXPartsById?: Readonly<Record<string, readonly ReviewPart[]>>;
  readonly posts: readonly SamplePost[];
  readonly reviewerName: string;
  readonly showLegalLinks?: boolean;
  readonly submittingPostId?: string | null;
  readonly token: string;
  /** Posts whose content the server could not return: nobody can decide on them. */
  readonly unavailablePostIds?: readonly string[];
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

export const resolveReviewParts = (
  post: SamplePost,
  explicitParts: readonly ReviewPart[] | undefined,
): readonly ReviewPart[] => {
  if (explicitParts !== undefined && explicitParts.length > 0) {
    return explicitParts;
  }

  const [second, ...trailing] = post.preservedParts?.tail ?? [];
  const parts: ReviewPart[] = [{ mediaIds: [...post.mediaIds], text: post.text }];
  if (post.threadFollowUp.trim().length > 0) {
    parts.push({ mediaIds: [...(second?.mediaIds ?? [])], text: post.threadFollowUp });
  }
  for (const part of trailing) {
    parts.push({ mediaIds: [...part.mediaIds], text: part.text });
  }

  return parts;
};

interface ReviewPostContext<M> {
  readonly nameValid: boolean;
  readonly options: ExternalReviewViewOptions<M>;
  readonly post: SamplePost;
  readonly workspaceMediaById: ReadonlyMap<string, ReviewMediaItem>;
}

const renderReviewFirstComments = <M>(
  h: Html.H<M>,
  post: SamplePost,
  targets: readonly ReviewTarget[] | undefined,
) => {
  const commentLines = formatFirstCommentLines({
    connections: targets?.map((target) => ({
      handle: target.accountLabel ?? "",
      id: target.accountId,
      name: "",
    })),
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
      commentLines.map((line) => h.p.key(`rev-fc-${post.id}-${line.key}`).children(line.formatted)),
    );
};

const renderRecordedDecision = <M>(h: Html.H<M>, decision: SampleReviewDecision) => {
  const when = decision.decidedAt !== null ? ` · ${decision.decidedAt}` : "";
  const comment = decision.comment.length > 0 ? ` — "${decision.comment}"` : "";

  return h.p
    .class(
      decision.decision === "changesRequested"
        ? "text-xs text-amber-700 dark:text-amber-400"
        : "text-xs text-emerald-700 dark:text-emerald-400",
    )
    .children(
      `Recorded by ${decision.reviewerName ?? ""}${when}: ${decisionLabel[decision.decision]}${comment}`,
    );
};

/** Why a post can't be answered, or can't be approved. */
const renderReviewNotices = <M>(
  h: Html.H<M>,
  notices: { readonly isMediaMissing: boolean; readonly isUnavailable: boolean },
) => [
  notices.isUnavailable &&
    PealCallout(h, {
      body: "Reload the page. If the post still doesn't show, ask the sender to check it.",
      title: "This post can't be shown yet",
      tone: "danger",
    }),
  notices.isMediaMissing &&
    PealCallout(h, {
      body: "Some media in this post can't be shown here, so it can't be approved. Ask the sender to check it.",
      title: "Media missing",
      tone: "danger",
    }),
];

const buildReviewPostMediaMap = (
  workspaceMediaById: ReadonlyMap<string, ReviewMediaItem>,
  postMedia: readonly ReviewMediaItem[] | undefined,
): ReadonlyMap<string, ReviewMediaItem> =>
  new Map<string, ReviewMediaItem>([
    ...workspaceMediaById,
    ...(postMedia ?? []).map((item) => [item.id, item] as const),
  ]);

const hasMissingReviewMedia = (
  parts: readonly ReviewPart[],
  targets: readonly ReviewTarget[] | undefined,
  mediaById: ReadonlyMap<string, ReviewMediaItem>,
): boolean => targets !== undefined && missingReviewMedia(parts, targets, mediaById).length > 0;

const resolveReviewCommentValue = (
  draft: string | undefined,
  decision: SampleReviewDecision | undefined,
): string => draft ?? decision?.comment ?? "";

const resolveReviewPostState = <M>(context: ReviewPostContext<M>) => {
  const { nameValid, options, post, workspaceMediaById } = context;
  const decision = options.decisions.find((d) => d.postId === post.id);
  const isBusy = options.submittingPostId === post.id;
  const parts = resolveReviewParts(post, options.postPartsById?.[post.id]);
  const targets = options.postTargetsById?.[post.id];
  const mediaById = buildReviewPostMediaMap(workspaceMediaById, options.postMediaById?.[post.id]);
  const isUnavailable = options.unavailablePostIds?.includes(post.id) === true;

  return {
    cannotAnswer: !nameValid || isBusy || isUnavailable,
    commentValue: resolveReviewCommentValue(options.commentDrafts[post.id], decision),
    currentStatus: decision?.decision ?? "pending",
    decision,
    isBusy,
    isMediaMissing: hasMissingReviewMedia(parts, targets, mediaById),
    isUnavailable,
    mediaById,
    parts,
    targets,
  };
};

const renderReviewActionButtons = <M>(
  h: Html.H<M>,
  params: {
    readonly cannotAnswer: boolean;
    readonly isBusy: boolean;
    readonly isMediaMissing: boolean;
    readonly nameValid: boolean;
    readonly onRecordDecision: ExternalReviewViewOptions<M>["onRecordDecision"];
    readonly postId: string;
  },
) => {
  const buttonLabel = params.isBusy ? "Saving…" : "Request changes";
  const approveLabel = params.isBusy ? "Saving…" : "Approve";

  return h.div.class("flex flex-wrap items-center justify-end gap-2 pt-1").children(
    params.cannotAnswer &&
      !params.nameValid &&
      h.span
        .class("mr-auto text-xs text-muted-foreground")
        .children("Enter your name above to respond"),
    PealButton(h, {
      children: [buttonLabel],
      disabled: params.cannotAnswer,
      focusableWhenDisabled: true,
      onPress: params.onRecordDecision(params.postId, "changesRequested"),
      size: "sm",
      variant: "secondary",
    }),
    PealButton(h, {
      children: [approveLabel],
      disabled: params.cannotAnswer || params.isMediaMissing,
      focusableWhenDisabled: true,
      onPress: params.onRecordDecision(params.postId, "approved"),
      size: "sm",
      variant: "primary",
    }),
  );
};

const renderReviewPost = <M>(h: Html.H<M>, context: ReviewPostContext<M>) => {
  const { nameValid, options, post } = context;
  const state = resolveReviewPostState(context);
  const { decision, isMediaMissing, isUnavailable } = state;

  return PealCard(h, {
    action: [
      PealBadge(h, {
        label: decisionLabel[state.currentStatus],
        tone: decisionTone[state.currentStatus],
      }),
    ],
    children: [
      h.div.class("space-y-3").children(
        h.div
          .class("flex flex-wrap gap-x-3.5 gap-y-1.5")
          .children(
            post.platforms.map((platform) =>
              PealPlatformLabel(h, { key: `rev-${post.id}-${platform}`, platform }),
            ),
          ),
        !isUnavailable &&
          renderPostVersions(h, {
            explicitXParts: options.postXPartsById?.[post.id],
            keyPrefix: `rev-${post.id}`,
            mediaById: state.mediaById,
            post,
            shared: state.parts,
            targets: state.targets,
          }),
        renderReviewFirstComments(h, post, state.targets),
        PealTextarea(h, {
          id: `review-note-${post.id}`,
          label: "Comment",
          onInput: (value) => options.onChangeComment(post.id, value),
          placeholder: "Optional feedback…",
          rows: 2,
          value: state.commentValue,
        }),
        decision !== undefined &&
          decision.reviewerName !== null &&
          renderRecordedDecision(h, decision),
        ...renderReviewNotices(h, { isMediaMissing, isUnavailable }),
        renderReviewActionButtons(h, {
          cannotAnswer: state.cannotAnswer,
          isBusy: state.isBusy,
          isMediaMissing,
          nameValid,
          onRecordDecision: options.onRecordDecision,
          postId: post.id,
        }),
      ),
    ],
    description: post.scheduledAtLabel,
    key: post.id,
    title: post.title,
  });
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
  const workspaceMediaById = new Map<string, ReviewMediaItem>(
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
    .class("min-h-dvh bg-gray-100 px-4 py-8 dark:bg-obsidian-950 dark:text-white")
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
                  h.p
                    .class("text-xs text-gray-500 dark:text-obsidian-400")
                    .children("Approve each post or ask for changes."),
                ),
              ),
            totalCount > 0 &&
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
              h.div
                .class("space-y-4")
                .children(
                  reviewPosts.map((post) =>
                    renderReviewPost(h, { nameValid, options, post, workspaceMediaById }),
                  ),
                ),
            h.footer
              .class(
                "space-y-1.5 rounded-xl border border-gray-200/80 bg-white/80 px-4 py-3 text-[11px] leading-relaxed text-gray-500 dark:border-obsidian-800 dark:bg-obsidian-900/70 dark:text-obsidian-400",
              )
              .children(
                h.p.children(
                  "Your reviewer name, decisions, and comments are stored in this workspace so the team can review your feedback. No account is required.",
                ),
                options.showLegalLinks === true &&
                  h.p.children(
                    "See Peal's ",
                    h.a
                      .attrs({
                        href: "https://peal.social/legal/privacy-policy",
                        rel: "noopener noreferrer",
                        target: "_blank",
                      })
                      .class("underline hover:text-gray-900 dark:hover:text-white")
                      .children("Privacy Policy"),
                    " and ",
                    h.a
                      .attrs({
                        href: "https://peal.social/legal/data-deletion",
                        rel: "noopener noreferrer",
                        target: "_blank",
                      })
                      .class("underline hover:text-gray-900 dark:hover:text-white")
                      .children("User Data Deletion"),
                    " instructions for how Peal Cloud handles review data and how to exercise your rights.",
                  ),
              ),
          ),
      ),
    );
};
