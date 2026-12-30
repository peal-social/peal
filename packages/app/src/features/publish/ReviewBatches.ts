import type { PealBadgeTone } from "@peal/ui/app";
import {
  cx,
  pealBadge,
  pealButton,
  pealIcon,
  pealIcons,
  pealSettingsGroup,
  pealSettingsGroupItem,
} from "@peal/ui/app";
import * as Array from "effect/Array";
import type { Html } from "effect/ui/html";
import { formatDateTimeInZone } from "../../app/ScheduleTime.ts";
import type { ReviewBatchDetail } from "../../state/ReviewBatchDetail.ts";
import type {
  SamplePost,
  SampleReviewBatchDecision,
  SampleReviewBatchSummary,
} from "../../state/WorkspaceData.ts";

export interface ReviewBatchActions<M> {
  readonly onCopyLink: (reviewBatchId: string) => M;
  readonly onOpenPost: (postId: string) => M;
  readonly onRetryDetail: (reviewBatchId: string) => M;
  readonly onRevoke: (reviewBatchId: string) => M;
  readonly onToggle: (reviewBatchId: string) => M;
}

interface ReviewBatchesOptions<M> {
  readonly actions: ReviewBatchActions<M>;
  readonly batches: readonly SampleReviewBatchSummary[];
  readonly details: Readonly<Record<string, ReviewBatchDetail>>;
  readonly expandedBatchId: string | null;
  readonly onShare?: M | undefined;
  readonly posts: readonly SamplePost[];
  readonly timezone: string;
}

/** The answer that counts for each post: the newest one, from any link. */
export const latestReviewAnswers = (
  batches: readonly SampleReviewBatchSummary[],
): ReadonlyMap<string, SampleReviewBatchDecision> => {
  const oldestFirst = batches
    .flatMap(({ decisions }) => decisions ?? [])
    .toSorted((left, right) => left.decidedAt.localeCompare(right.decidedAt));

  return new Map(oldestFirst.map((decision) => [decision.postId, decision]));
};

/** The newest answer on a post when it asks for changes nobody has made yet. */
export const openChangeRequest = (
  answers: ReadonlyMap<string, SampleReviewBatchDecision>,
  post: Pick<SamplePost, "id" | "status">,
): SampleReviewBatchDecision | null => {
  const answer = answers.get(post.id);

  return answer?.decision === "changesRequested" && !answer.outdated && post.status !== "published"
    ? answer
    : null;
};

/** Every answer of a batch: in full once its details are here, and until then as the list has it. */
const answersOf = (
  batch: SampleReviewBatchSummary,
  detail: ReviewBatchDetail | undefined,
  posts: readonly SamplePost[],
): readonly SampleReviewBatchDecision[] => {
  const listed = batch.decisions ?? [];
  if (detail?._tag !== "Loaded") {
    return listed;
  }

  return Object.entries(detail.decisions).map(([postId, answer]) => {
    const known = listed.find(
      (item) => item.postId === postId && item.decidedAt === answer.decidedAt,
    );
    const currentRevision =
      posts.find(({ id }) => id === postId)?.reviewContent?.revision ?? answer.revision ?? 0;

    return {
      comment: answer.comment,
      decidedAt: answer.decidedAt,
      decision: answer.decision,
      outdated: known?.outdated ?? currentRevision > (answer.revision ?? currentRevision),
      postId,
      reviewerName: answer.reviewerName,
    };
  });
};

const progressLabelOf = (batch: SampleReviewBatchSummary): string => {
  if (batch.status === "revoked") {
    return "Revoked";
  }

  return batch.status === "completed"
    ? "Completed"
    : `${String(batch.decidedCount)} of ${String(batch.postCount)} decided`;
};

interface CountBadge {
  readonly count: number;
  readonly label: string;
  readonly tone: PealBadgeTone;
}

/** Only what the list knows. Left-out counts are not zeros, so they show no badge at all. */
const countBadgesOf = (batch: SampleReviewBatchSummary): readonly CountBadge[] => {
  const waiting = batch.status === "open" ? batch.postCount - batch.decidedCount : 0;
  const changes = batch.changesRequestedCount ?? 0;

  return [
    { count: batch.approvedCount ?? 0, label: "approved", tone: "success" as const },
    {
      count: changes,
      label: changes === 1 ? "change requested" : "changes requested",
      tone: "yellow" as const,
    },
    { count: waiting, label: "waiting", tone: "neutral" as const },
  ].filter(({ count }) => count > 0);
};

const renderAnswer = <M>(h: Html.H<M>, answer: SampleReviewBatchDecision, timezone: string) => [
  h.p
    .key("who")
    .class("text-sm break-words text-gray-500 dark:text-obsidian-400")
    .children(`${answer.reviewerName} · ${formatDateTimeInZone(answer.decidedAt, timezone)}`),
  answer.comment !== null &&
    answer.comment.trim().length > 0 &&
    h.blockquote
      .key("comment")
      .class(
        "border-l-2 border-gray-200 pl-3 text-sm break-words whitespace-pre-wrap text-gray-950 dark:border-obsidian-600 dark:text-white",
      )
      .children(answer.commentTruncated === true ? `${answer.comment}…` : answer.comment),
];

const renderPostAnswer = <M>(
  h: Html.H<M>,
  options: ReviewBatchesOptions<M>,
  {
    answer,
    postId,
  }: { readonly answer: SampleReviewBatchDecision | undefined; readonly postId: string },
) => {
  const post = options.posts.find(({ id }) => id === postId);
  const { actions } = options;

  return h.li
    .key(postId)
    .class("space-y-2 py-3 first:pt-0 last:pb-0")
    .children(
      h.div.class("flex flex-wrap items-center gap-2").children(
        post !== undefined
          ? h.button
              .attr("type", "button")
              .class(
                "min-w-0 cursor-pointer rounded-sm text-left text-sm font-medium break-words text-gray-950 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-white",
              )
              .on("click", actions.onOpenPost(postId))
              .children(post.title)
          : h.span
              .class("text-sm text-gray-500 dark:text-obsidian-400")
              .children("A post that isn't listed any more"),
        answer === undefined && pealBadge(h, { label: "Waiting", tone: "neutral" }),
        answer !== undefined &&
          pealBadge(h, {
            label: answer.decision === "approved" ? "Approved" : "Changes requested",
            tone: answer.decision === "approved" ? "success" : "yellow",
          }),
        answer?.outdated === true &&
          pealBadge(h, { label: "Edited since review", tone: "neutral" }),
      ),
      answer !== undefined && renderAnswer(h, answer, options.timezone),
    );
};

/** What stands between the answers in the list and the full ones. */
const renderDetailStatus = <M>(
  h: Html.H<M>,
  detail: ReviewBatchDetail | undefined,
  onRetry: M | undefined,
) => {
  if (detail?._tag === "Loading") {
    return h.p
      .attr("role", "status")
      .class("text-sm text-gray-500 dark:text-obsidian-400")
      .children("Loading the answers…");
  }

  return (
    detail?._tag === "Failed" &&
    h.div
      .class("flex flex-wrap items-center gap-2 text-sm text-gray-500 dark:text-obsidian-400")
      .children(
        h.p.attr("role", "alert").children("The full answers didn't load."),
        onRetry !== undefined &&
          pealButton(h, {
            children: ["Try again"],
            onPress: onRetry,
            size: "sm",
            variant: "ghost",
          }),
      )
  );
};

const renderBatchAnswers = <M>(
  h: Html.H<M>,
  options: ReviewBatchesOptions<M>,
  batch: SampleReviewBatchSummary,
) => {
  const detail = options.details[batch.id];
  const answers = new Map(
    answersOf(batch, detail, options.posts).map((answer) => [answer.postId, answer]),
  );
  const postIds = batch.postIds ?? [...answers.keys()];
  // An older list doesn't say which posts are in the link, so nothing says they all wait.
  const nothingYet =
    Array.isReadonlyArrayEmpty(postIds) && (detail === undefined || detail._tag === "Loaded");
  const link = detail?._tag === "Loaded" ? detail.reviewUrl : null;

  return h.div
    .attr("id", `review-batch-answers-${batch.id}`)
    .class("mt-4 space-y-4")
    .children(
      renderDetailStatus(h, detail, options.actions.onRetryDetail(batch.id)),
      Array.isReadonlyArrayNonEmpty(postIds) &&
        h.ul
          .attr("aria-label", `Answers for ${batch.title}`)
          .class("divide-y divide-gray-200 dark:divide-obsidian-700")
          .children(
            postIds.map((postId) =>
              renderPostAnswer(h, options, { answer: answers.get(postId), postId }),
            ),
          ),
      nothingYet &&
        h.p.class("text-sm text-gray-500 dark:text-obsidian-400").children("No answers yet."),
      link !== null &&
        h.p
          .class("text-xs break-all text-gray-500 select-all dark:text-obsidian-400")
          .children(link),
    );
};

const renderBatchRow = <M>(
  h: Html.H<M>,
  options: ReviewBatchesOptions<M>,
  batch: SampleReviewBatchSummary,
) => {
  const { actions } = options;
  const isExpanded = options.expandedBatchId === batch.id;
  const badges = countBadgesOf(batch);

  return h.div
    .key(`batch-row-${batch.id}`)
    .class("px-4 py-4 sm:px-6")
    .children(
      h.div.class("flex flex-wrap items-center justify-between gap-x-4 gap-y-3").children(
        h.button
          .attrs({
            "aria-controls": isExpanded ? `review-batch-answers-${batch.id}` : undefined,
            "aria-expanded": isExpanded ? "true" : "false",
            type: "button",
          })
          .class(
            "flex min-w-0 flex-1 basis-44 cursor-pointer items-start gap-3 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          )
          .on("click", actions.onToggle(batch.id))
          .children(
            pealIcon(
              h,
              pealIcons.chevronRight,
              cx(
                "mt-0.5 h-4 w-4 shrink-0 text-gray-500 transition-transform dark:text-obsidian-400",
                isExpanded && "rotate-90",
              ),
            ),
            h.span
              .class("min-w-0 space-y-1")
              .children(
                h.span
                  .class("block text-sm font-medium break-words text-gray-950 dark:text-white")
                  .children(batch.title),
                h.span
                  .class("block text-sm break-words text-gray-500 dark:text-obsidian-400")
                  .children(`${progressLabelOf(batch)} · Expires ${batch.expiresAtLabel}`),
                Array.isReadonlyArrayNonEmpty(badges) &&
                  h.span
                    .class("flex flex-wrap gap-2 pt-1")
                    .children(
                      badges.map(({ count, label, tone }) =>
                        pealBadge(h, { key: label, label: `${String(count)} ${label}`, tone }),
                      ),
                    ),
              ),
          ),
        // A completed batch's link still opens until it expires.
        batch.status !== "revoked" &&
          h.div.class("ml-auto flex shrink-0 flex-wrap items-center justify-end gap-2").children(
            pealButton(h, {
              ariaLabel: `Copy link to ${batch.title}`,
              children: ["Copy link"],
              onPress: actions.onCopyLink(batch.id),
              size: "sm",
              variant: "secondary",
            }),
            pealButton(h, {
              ariaLabel: `Revoke ${batch.title}`,
              children: ["Revoke"],
              onPress: actions.onRevoke(batch.id),
              size: "sm",
              variant: "secondary",
            }),
          ),
      ),
      isExpanded && renderBatchAnswers(h, options, batch),
    );
};

/** The links sent to clients, with what the clients answered. */
export const renderReviewBatchesGroup = <M>(h: Html.H<M>, options: ReviewBatchesOptions<M>) => {
  const { batches, onShare } = options;

  if (Array.isReadonlyArrayEmpty(batches)) {
    return (
      onShare !== undefined &&
      pealSettingsGroup(h, {
        children: [
          pealSettingsGroupItem(h, {
            children: [
              pealButton(h, {
                children: ["Create link"],
                onPress: onShare,
                size: "sm",
                variant: "secondary",
              }),
            ],
            description: "Clients approve posts or ask for changes without an account.",
            key: "review-batches-empty",
            layout: "inline",
            title: "Share posts with a client",
          }),
        ],
        key: "review-batches-group",
        title: "Review links",
      })
    );
  }

  return pealSettingsGroup(h, {
    children: batches.map((batch) => renderBatchRow(h, options, batch)),
    key: "review-batches-group",
    title: "Review links",
  });
};
