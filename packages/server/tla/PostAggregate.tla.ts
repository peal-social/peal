/**
 * TLA-ts formal verification model of FIXED `packages/domain/src/publishing/Post.aggregate.ts`:
 * - `cancelled` is strictly terminal (SchedulePost, UpdatePost, RetryTarget, RecordTargetOutcome reject/ignore).
 * - `UpdatePost` from `partialFailure` preserves already-published targets via `mergeUpdatedTargets`.
 * - `RetryTarget` isolates only the retried failed target without resetting sibling failed or unconfirmed targets.
 * - `RecordTargetOutcome` is idempotent for already-published targets (never double-publishes).
 */

type PostStatus =
  | "draft"
  | "scheduled"
  | "publishing"
  | "published"
  | "partialFailure"
  | "failed"
  | "unconfirmed"
  | "cancelled";

type TargetStatus = "pending" | "published" | "failed" | "unconfirmed";
type TargetId = "t1" | "t2";
type Outcome = "published" | "failed" | "unconfirmed";

let postStatus: PostStatus = "draft";
let t1: TargetStatus = "pending";
let t2: TargetStatus = "pending";
let everCancelled = false;
let t1LivePublishedCount = 0;
let t2LivePublishedCount = 0;
let siblingClobberedByRetry = false;

export const cancelPost = () => {
  if (postStatus === "cancelled" || postStatus === "published" || postStatus === "publishing") {
    return;
  }
  postStatus = "cancelled";
  everCancelled = true;
};

export const schedulePost = () => {
  if (
    postStatus === "cancelled" ||
    postStatus === "published" ||
    postStatus === "publishing" ||
    postStatus === "unconfirmed"
  ) {
    return;
  }
  postStatus = "scheduled";
};

export const startPublishing = () => {
  if (postStatus !== "scheduled" && postStatus !== "failed" && postStatus !== "partialFailure") {
    return;
  }
  postStatus = "publishing";
  if (t1 === "failed") t1 = "pending";
  if (t2 === "failed") t2 = "pending";
};

const isRetryablePostStatus = (status: PostStatus): boolean =>
  status === "failed" ||
  status === "partialFailure" ||
  status === "unconfirmed" ||
  status === "publishing";

const retryFirstTarget = () => {
  if (t1 !== "failed") return;
  const previousSibling = t2;
  t1 = "pending";
  postStatus = "publishing";
  if (t2 !== previousSibling) siblingClobberedByRetry = true;
};

const retrySecondTarget = () => {
  if (t2 !== "failed") return;
  const previousSibling = t1;
  t2 = "pending";
  postStatus = "publishing";
  if (t1 !== previousSibling) siblingClobberedByRetry = true;
};

export const retryTarget = (target: TargetId) => {
  if (!isRetryablePostStatus(postStatus)) return;
  if (target === "t1") {
    retryFirstTarget();
  } else {
    retrySecondTarget();
  }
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

const derivePostStatus = (first: TargetStatus, second: TargetStatus): PostStatus => {
  if (first === "pending" || second === "pending") return "publishing";
  if (first === "unconfirmed" || second === "unconfirmed") return "unconfirmed";
  if (first === "published" && second === "published") return "published";
  if (first === "published" || second === "published") return "partialFailure";

  return "failed";
};

export const recordOutcome = (target: TargetId, outcome: Outcome) => {
  if (postStatus !== "publishing") return;
  if (target === "t1" && t1 === "published") return;
  if (target === "t2" && t2 === "published") return;

  if (target === "t1") {
    if (outcome === "published" && t1LivePublishedCount < 2) {
      t1LivePublishedCount = t1LivePublishedCount + 1;
    }
    t1 = outcome;
  } else {
    if (outcome === "published" && t2LivePublishedCount < 2) {
      t2LivePublishedCount = t2LivePublishedCount + 1;
    }
    t2 = outcome;
  }

  postStatus = derivePostStatus(t1, t2);
};

export const cancelledStaysCancelled = () => !everCancelled || postStatus === "cancelled";

export const noDoublePublishOnPartialFailureEdit = () =>
  t1LivePublishedCount <= 1 && t2LivePublishedCount <= 1;

export const retryTargetIsolatesSiblings = () => !siblingClobberedByRetry;
