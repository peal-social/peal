import * as DateTime from "effect/DateTime";
import { lengthOf } from "../publishing/WorkspacePostsLimit.ts";
import { withoutOldest } from "../shared/WorkspaceListLimits.ts";
import type { ReviewBatchStatus } from "./ReviewBatch.aggregate.ts";

/** How many review batches `WorkspaceReviews` lists. The oldest ones that are over leave it first. */
export const maxListedReviewBatches = 300;

/**
 * `WorkspaceReviews` keeps all listed batches of a workspace in one stored value, which every read
 * loads and every event writes again. This cap keeps it well under database object size limits, in
 * characters of JSON. Full untruncated decisions always live on the `ReviewBatch` aggregate.
 */
export const maxWorkspaceReviewsLength = 4 * 1024 * 1024;

/** Maximum character length of a decision's `commentPreview` stored inside `WorkspaceReviews`. */
export const maxListedReviewCommentPreviewLength = 240;

/** Maximum character length of a decision's `reviewerName` stored inside `WorkspaceReviews`. */
export const maxListedReviewerNameLength = 80;

export interface ListedReviewBatch {
  readonly expiresAt: DateTime.Utc;
  readonly status: ReviewBatchStatus;
}

/** Whether the reviewer can still answer. */
export const isOpenReviewBatch = (batch: ListedReviewBatch, now: DateTime.Utc): boolean =>
  batch.status === "open" && DateTime.isGreaterThan(batch.expiresAt, now);

const totalReviewsLength = <Batch extends ListedReviewBatch>(
  batches: Readonly<Record<string, Batch>>,
): number => Object.values(batches).reduce((length, batch) => length + lengthOf(batch), 0);

/**
 * Keeps `WorkspaceReviews` within both `maxListedReviewBatches` and `maxWorkspaceReviewsLength`
 * once `changedBatchId` is added or updated.
 *
 * Eviction order (preserving `changedBatchId` and open batches as long as possible):
 * 1. Enforce `maxListedReviewBatches` by dropping oldest closed/revoked/expired batches.
 * 2. Strip decision previews and `postIds` from oldest closed/revoked/expired batches.
 * 3. Drop oldest closed/revoked/expired batches entirely.
 * 4. Trim decision previews on oldest open batches (then strip `decisions` if still over 4 MiB).
 * 5. Trim `changedBatchId` itself only as a last resort so the view never exceeds the cap.
 */
export const fitWorkspaceReviews = <Batch extends ListedReviewBatch>(options: {
  readonly batches: Readonly<Record<string, Batch>>;
  readonly changedBatchId: string;
  readonly now: DateTime.Utc;
  readonly stripDecisions: (batch: Batch) => Batch;
  readonly trimDecisionPreviews: (batch: Batch) => Batch;
}): Readonly<Record<string, Batch>> => {
  const { batches, changedBatchId, now, stripDecisions, trimDecisionPreviews } = options;
  const countBounded = withoutOldest(
    batches,
    maxListedReviewBatches,
    (batch, id) => id !== changedBatchId && !isOpenReviewBatch(batch, now),
  );
  let length = totalReviewsLength(countBounded);
  if (length <= maxWorkspaceReviewsLength) {
    return countBounded;
  }

  const kept = new Map(Object.entries(countBounded));
  const replace = (id: string, change: (batch: Batch) => Batch | undefined): void => {
    const batch = kept.get(id);
    if (batch === undefined || length <= maxWorkspaceReviewsLength) {
      return;
    }

    const next = change(batch);
    length += (next === undefined ? 0 : lengthOf(next)) - lengthOf(batch);
    if (next === undefined) {
      kept.delete(id);
    } else {
      kept.set(id, next);
    }
  };

  const closedIds = Object.keys(countBounded).filter((id) => {
    const batch = countBounded[id];

    return id !== changedBatchId && batch !== undefined && !isOpenReviewBatch(batch, now);
  });

  for (const id of closedIds) {
    replace(id, stripDecisions);
  }

  for (const id of closedIds) {
    replace(id, () => undefined);
  }

  const otherOpenIds = Object.keys(countBounded).filter((id) => {
    const batch = countBounded[id];

    return id !== changedBatchId && batch !== undefined && isOpenReviewBatch(batch, now);
  });

  for (const id of otherOpenIds) {
    replace(id, trimDecisionPreviews);
  }

  for (const id of otherOpenIds) {
    replace(id, stripDecisions);
  }

  replace(changedBatchId, trimDecisionPreviews);
  replace(changedBatchId, stripDecisions);

  return Object.fromEntries(kept);
};
