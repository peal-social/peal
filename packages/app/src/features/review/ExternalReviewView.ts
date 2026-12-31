import {
  pealBadge,
  pealButton,
  pealCallout,
  pealCard,
  pealEmptyState,
  pealIcons,
  pealInput,
  pealMarkSvg,
  pealTextarea,
  pealStandaloneCard,
} from "@peal/ui/app";
import * as Array from "effect/Array";
import type { Html } from "effect/ui/html";
import type { ReviewPart, ReviewTarget } from "../../state/ReviewContent.ts";
import type {
  SampleMediaAsset,
  SamplePost,
  SampleReviewDecision,
} from "../../state/WorkspaceData.ts";
import { formatFirstCommentLines } from "../publish/FirstCommentDisplay.ts";
import { deadLinkCopy } from "./DeadLinkCopy.ts";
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
  readonly title: string;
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
  if (explicitParts !== undefined && Array.isReadonlyArrayNonEmpty(explicitParts)) {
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
  /** Every post has an answer. The server takes no more of them. */
  readonly isClosed: boolean;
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
      "space-y-1 rounded-lg border border-ui-border-base bg-ui-bg-subtle px-3 py-2 txt-compact-xsmall text-ui-fg-subtle break-words",
    )
    .children(
      commentLines.map((line) => h.p.key(`rev-fc-${post.id}-${line.key}`).children(line.formatted)),
    );
};

const renderRecordedDecision = <M>(h: Html.H<M>, decision: SampleReviewDecision) => {
  const when = decision.decidedAt !== null ? ` · ${decision.decidedAt}` : "";
  const comment = decision.comment.length > 0 ? `. "${decision.comment}"` : "";

  return h.p
    .class(
      decision.decision === "changesRequested"
        ? "txt-compact-xsmall-plus text-ui-tag-orange-text"
        : "txt-compact-xsmall-plus text-ui-tag-green-text",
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
    pealCallout(h, {
      body: "Reload the page. If the post still doesn't show, ask the sender to check it.",
      title: "This post can't be shown yet",
      tone: "danger",
    }),
  notices.isMediaMissing &&
    pealCallout(h, {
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
  const decision = options.decisions.find((candidate) => candidate.postId === post.id);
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
        .class("mr-auto txt-compact-xsmall text-ui-fg-muted")
        .children("Add your name above to answer"),
    pealButton(h, {
      children: [buttonLabel],
      disabled: params.cannotAnswer,
      focusableWhenDisabled: true,
      onPress: params.onRecordDecision(params.postId, "changesRequested"),
      size: "sm",
      variant: "secondary",
    }),
    pealButton(h, {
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
  const { isClosed, nameValid, options, post } = context;
  const state = resolveReviewPostState(context);
  const { decision, isMediaMissing, isUnavailable } = state;

  return pealCard(h, {
    action: [
      pealBadge(h, {
        label: decisionLabel[state.currentStatus],
        tone: decisionTone[state.currentStatus],
      }),
    ],
    children: [
      h.div.class("space-y-3").children(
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
        !isClosed &&
          pealTextarea(h, {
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
        !isClosed &&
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
export const externalReviewView = <M>(h: Html.H<M>, options: ExternalReviewViewOptions<M>) => {
  const reviewPosts = options.posts.filter(
    (post) =>
      post.status === "inReview" ||
      options.decisions.some((decision) => decision.postId === post.id),
  );
  const approvedCount = reviewPosts.filter(
    (post) =>
      options.decisions.find((decision) => decision.postId === post.id)?.decision === "approved",
  ).length;
  const totalCount = reviewPosts.length;
  const isClosed =
    Array.isReadonlyArrayNonEmpty(reviewPosts) &&
    reviewPosts.every((post) =>
      options.decisions.some(
        ({ decision, postId }) => postId === post.id && decision !== "pending",
      ),
    );
  const nameValid = options.reviewerName.trim().length > 0;
  const isLoading = options.loading === true;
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

  if (!isLoading && options.error !== undefined && options.error !== null) {
    return pealStandaloneCard(h, {
      description: deadLinkCopy(options.error),
      markIdPrefix: "review-error-mark",
      title: "This review link doesn't work",
    });
  }

  if (isLoading) {
    return h.main
      .class("flex min-h-dvh items-center justify-center bg-ui-bg-subtle text-ui-fg-muted")
      .children(h.h1.attr("role", "status").class("txt-compact-small").children("Loading…"));
  }

  return h.main.class("min-h-dvh bg-ui-bg-subtle px-4 py-10 text-ui-fg-base").children(
    h.div.class("mx-auto max-w-2xl space-y-8").children(
      h.header.class("flex flex-wrap items-center justify-between gap-3").children(
        h.div
          .class("flex items-center gap-2.5")
          .children(
            pealMarkSvg(h, { idPrefix: "review-header", size: 26 }),
            h.h1.class("h2-core text-ui-fg-base").children(options.title),
          ),
        totalCount > 0 &&
          h.div.class("flex items-center gap-2").children(
            pealBadge(h, {
              label: `${String(approvedCount)} / ${String(totalCount)} approved`,
              tone: approvedCount === totalCount && totalCount > 0 ? "success" : "lavender",
            }),
          ),
      ),
      h.div.class("space-y-5").children(
        isClosed &&
          pealCallout(h, {
            title: "Every post has an answer. You can close this page.",
            tone: "success",
          }),
        !isClosed &&
          pealInput(h, {
            hint: "The sender sees it next to your answers.",
            id: "reviewer-display-name",
            label: "Your name",
            onInput: options.onChangeReviewerName,
            value: options.reviewerName,
          }),
        Array.isReadonlyArrayEmpty(reviewPosts) &&
          pealEmptyState(h, {
            icon: pealIcons.circleCheck,
            title: "Nothing to review",
          }),
        Array.isReadonlyArrayNonEmpty(reviewPosts) &&
          h.div
            .class("space-y-4")
            .children(
              reviewPosts.map((post) =>
                renderReviewPost(h, { isClosed, nameValid, options, post, workspaceMediaById }),
              ),
            ),
        h.footer.class("space-y-1 txt-compact-xsmall text-ui-fg-muted").children(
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
                .class("underline underline-offset-2 transition-fg hover:text-ui-fg-base")
                .children("Privacy Policy"),
              " and ",
              h.a
                .attrs({
                  href: "https://peal.social/legal/data-deletion",
                  rel: "noopener noreferrer",
                  target: "_blank",
                })
                .class("underline underline-offset-2 transition-fg hover:text-ui-fg-base")
                .children("User Data Deletion"),
              " instructions for how Peal Cloud handles review data and how to exercise your rights.",
            ),
        ),
      ),
    ),
  );
};
