import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import { PublishDispatcher } from "../publishing/PublishDispatcher.external.ts";
import { retryPolicyDeliveryOrDie } from "../shared/PolicyRetry.ts";
import {
  ReviewBatch,
  ReviewBatchCreated,
  ReviewDecisionRecorded,
} from "./ReviewBatch.aggregate.ts";

/** Emits Standard Webhooks for review batch creation and recorded reviewer decisions. */
export class ReviewWebhooks extends Domain.Policy("ReviewWebhooks", {
  from: ReviewBatch,
  on: [ReviewBatchCreated, ReviewDecisionRecorded],
}) {}

export const ReviewWebhooksLive = ReviewWebhooks.toLayer(
  Effect.gen(function* () {
    const dispatcher = yield* PublishDispatcher;

    return Effect.fn(function* ({ envelope, event }) {
      const eventIdentity = `seq_${String(envelope.seq)}`;

      yield* Match.value(event).pipe(
        Match.tagsExhaustive({
          ReviewBatchCreated: (created) =>
            retryPolicyDeliveryOrDie(
              "ReviewWebhooks.emitWorkspaceEvent",
              {
                eventType: "review.batch_created",
                reviewBatchId: created.reviewBatchId,
                workspaceId: created.workspaceId,
              },
              dispatcher.emitWorkspaceEvent({
                event: {
                  data: {
                    expiresAt: created.expiresAt,
                    postIds: created.postIds,
                    reviewBatchId: created.reviewBatchId,
                  },
                  type: "review.batch_created",
                },
                eventIdentity,
                occurredAt: envelope.at,
                subjectId: created.reviewBatchId,
                workspaceId: created.workspaceId,
              }),
            ),
          ReviewDecisionRecorded: (recorded) =>
            retryPolicyDeliveryOrDie(
              "ReviewWebhooks.emitWorkspaceEvent",
              {
                eventType: "review.decision_recorded",
                postId: recorded.postId,
                reviewBatchId: recorded.reviewBatchId,
                workspaceId: recorded.workspaceId,
              },
              dispatcher.emitWorkspaceEvent({
                event: {
                  data: {
                    decidedAt: recorded.decidedAt,
                    decision: recorded.decision,
                    postId: recorded.postId,
                    reviewBatchId: recorded.reviewBatchId,
                    ...(recorded.revision !== undefined ? { revision: recorded.revision } : {}),
                  },
                  type: "review.decision_recorded",
                },
                eventIdentity,
                occurredAt: envelope.at,
                subjectId: recorded.reviewBatchId,
                workspaceId: recorded.workspaceId,
              }),
            ),
        }),
      );
    });
  }),
);
