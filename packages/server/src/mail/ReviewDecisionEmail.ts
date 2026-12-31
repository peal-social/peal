import type { PostState, ReviewAuditEntry, ReviewBatchState } from "@peal/domain";
import type { PealEmail } from "@peal/emails";
import type { PostId, ReviewBatchId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import { sha256Hex } from "../db/OperationalStore.ts";
import type { OperationalStoreShape } from "../db/OperationalStore.ts";
import type { CommittedDomainShape } from "../runtime/CommittedDomain.ts";
import { compositeKey } from "../shared/CompositeKey.ts";
import { stripTrailingSlashes } from "../shared/ServerHelpers.ts";
import type { MailerShape } from "./Mailer.ts";
import { UNNAMED_WORKSPACE } from "./UnnamedWorkspace.ts";
import { sendMailOnce, takeOwnerMail } from "./UserMail.ts";

type ActiveReviewBatch = Extract<ReviewBatchState, { readonly _tag: "Active" }>;

const previewOfPost = (post: PostState): string => {
  if (post._tag !== "Existing") {
    return "";
  }

  const title = post.title?.trim() ?? "";
  if (title.length > 0) {
    return title;
  }

  return post.parts[0]?.text.trim() ?? "";
};

/** Builds the owner notification email for a recorded client review decision. */
export const reviewDecisionRecordedEmail = (input: {
  readonly batch: ActiveReviewBatch;
  readonly decision: ReviewAuditEntry;
  readonly post: PostState;
  readonly reviewDashboardUrl: string;
  readonly workspaceName: string;
}): Extract<PealEmail, { readonly kind: "reviewDecisionRecorded" }> => ({
  batchTitle: input.batch.title,
  comment: input.decision.comment,
  decision: input.decision.decision,
  kind: "reviewDecisionRecorded",
  postPreview: previewOfPost(input.post),
  reviewDashboardUrl: input.reviewDashboardUrl,
  reviewerName: input.decision.reviewerName,
  workspaceName: input.workspaceName,
});

/** Deterministic idempotency key per recipient for one recorded review decision. */
export const reviewDecisionMailKey = (input: {
  readonly decision: ReviewAuditEntry;
  readonly feedbackDigest: string;
  readonly postId: PostId;
  readonly reviewBatchId: ReviewBatchId;
  readonly to: string;
  readonly workspaceId: string;
}): string =>
  compositeKey(
    "review-decision-mail",
    input.workspaceId,
    input.reviewBatchId,
    input.postId,
    String(input.decision.revision ?? 0),
    input.decision.decision,
    input.feedbackDigest,
    input.to.toLowerCase(),
  );

/**
 * Notifies workspace owners when a reviewer records a decision on a review batch.
 * Idempotent per (workspace, batch, post, revision, decision, feedback digest, recipient) via
 * `sendMailOnce` and bounded by the `"review"` owner mail allowance.
 */
export const sendReviewDecisionNotification = <E>(input: {
  readonly appUrl: string;
  readonly billingEnabled: boolean;
  readonly committed: CommittedDomainShape;
  readonly deliverEmail: (send: () => Effect.Effect<void, E>) => Effect.Effect<boolean>;
  readonly mailer: MailerShape;
  readonly mapStepError: (
    stepName: string,
  ) => <A, Err>(effect: Effect.Effect<A, Err>) => Effect.Effect<A, E>;
  readonly postId: PostId;
  readonly retry: <A>(run: () => Effect.Effect<A, E>) => Effect.Effect<A, E>;
  readonly reviewBatchId: ReviewBatchId;
  readonly store: OperationalStoreShape;
}): Effect.Effect<void, E> =>
  Effect.gen(function* () {
    const batch = yield* input.committed.reviewBatch(input.reviewBatchId);
    if (batch._tag !== "Active" || batch.status === "revoked") {
      return;
    }

    const decision = batch.decisions[input.postId];
    if (decision === undefined) {
      return;
    }

    const { workspaceId } = batch;
    const [owners, post, workspace] = yield* Effect.all(
      [
        input.retry(() =>
          input.store.listOwnerEmails(workspaceId).pipe(input.mapStepError("listOwnerEmails")),
        ),
        input.committed.post(input.postId),
        input.committed.workspace(workspaceId),
      ],
      { concurrency: 3 },
    );

    if (owners.length === 0) {
      return;
    }

    const workspaceName = workspace._tag === "Active" ? workspace.name : UNNAMED_WORKSPACE;
    const reviewDashboardUrl = `${stripTrailingSlashes(input.appUrl)}/${encodeURIComponent(workspaceId)}/publish?tab=reviews&batch=${encodeURIComponent(input.reviewBatchId)}`;
    const email = reviewDecisionRecordedEmail({
      batch,
      decision,
      post,
      reviewDashboardUrl,
      workspaceName,
    });

    const feedbackDigest = (yield* sha256Hex(
      `${decision.reviewerName}\u0000${decision.comment ?? ""}`,
    )).slice(0, 16);

    yield* Effect.forEach(
      owners,
      (to) => {
        const mailKey = reviewDecisionMailKey({
          decision,
          feedbackDigest,
          postId: input.postId,
          reviewBatchId: input.reviewBatchId,
          to,
          workspaceId,
        });
        const sendOne = Effect.gen(function* () {
          const allowed = yield* input.retry(() =>
            takeOwnerMail({
              billingEnabled: input.billingEnabled,
              sort: "review",
              store: input.store,
              to,
              workspaceId,
            }).pipe(input.mapStepError("takeOwnerMail")),
          );
          if (!allowed) {
            return false;
          }

          return yield* input.deliverEmail(() =>
            input.mailer
              .send({
                email,
                idempotencyKey: mailKey,
                to,
              })
              .pipe(input.mapStepError("reviewDecisionRecorded email")),
          );
        });

        return sendMailOnce(input.store, mailKey, sendOne);
      },
      { concurrency: 4, discard: true },
    );
  });
