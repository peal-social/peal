/**
 * TLA-ts formal verification model of FIXED `packages/domain/src/publishing/Post.aggregate.ts`:
 * - `cancelled` is strictly terminal (SchedulePost, UpdatePost, RecordTargetOutcome reject/ignore).
 * - `UpdatePost` from `partialFailure` preserves already-published targets via `mergeUpdatedTargets`.
 * - `RecordTargetOutcome` is idempotent for already-published targets (never double-publishes).
 */

type PostStatus =
  | "draft"
  | "scheduled"
  | "publishing"
  | "published"
  | "partialFailure"
  | "failed"
  | "cancelled";
type TargetStatus = "pending" | "published" | "failed";
type TargetId = "t1" | "t2";
type Outcome = "published" | "failed";

let postStatus: PostStatus = "draft";
let t1: TargetStatus = "pending";
let t2: TargetStatus = "pending";
let everCancelled = false;
let t1LivePublishedCount = 0;

export const cancelPost = () => {
  if (postStatus === "cancelled" || postStatus === "published") return;
  postStatus = "cancelled";
  everCancelled = true;
};

export const schedulePost = () => {
  if (postStatus === "cancelled" || postStatus === "published" || postStatus === "publishing") {
    return;
  }
  postStatus = "scheduled";
};

export const updatePost = () => {
  if (
    postStatus !== "draft" &&
    postStatus !== "scheduled" &&
    postStatus !== "failed" &&
    postStatus !== "partialFailure"
  ) {
    return;
  }
  postStatus = "draft";
  // mergeUpdatedTargets preserves already-published targets!
  if (t1 !== "published") t1 = "pending";
  if (t2 !== "published") t2 = "pending";
};

export const recordOutcome = (target: TargetId, outcome: Outcome) => {
  if (postStatus === "cancelled") return;
  if (target === "t1" && t1 === "published") return;
  if (target === "t2" && t2 === "published") return;

  if (target === "t1") {
    if (outcome === "published" && t1LivePublishedCount < 2) {
      t1LivePublishedCount = t1LivePublishedCount + 1;
    }
    t1 = outcome;
  } else {
    t2 = outcome;
  }

  if (t1 === "pending" || t2 === "pending") {
    postStatus = "publishing";
  } else if (t1 === "published" && t2 === "published") {
    postStatus = "published";
  } else if (t1 === "published" || t2 === "published") {
    postStatus = "partialFailure";
  } else {
    postStatus = "failed";
  }
};

export const cancelledStaysCancelled = () => !everCancelled || postStatus === "cancelled";
export const noDoublePublishOnPartialFailureEdit = () => t1LivePublishedCount <= 1;
