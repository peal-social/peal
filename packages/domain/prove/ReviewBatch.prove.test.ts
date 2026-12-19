import * as Prove from "@alchemy.run/domain/Prove";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  isFirstReviewDecision,
  isReviewBatchCompletedAfterDecision,
  matchesReviewToken,
  putReviewDecision,
  ReviewBatch,
} from "../src/reviews/Reviews.model.ts";
import { holdsFor, proofTimeoutMs } from "./proof.ts";

const at = (file: string) => new URL(`../${file}`, import.meta.url);

describe("ReviewBatch formal SMT proofs (Prove)", () => {
  it.effect(
    "proves ReviewBatch keeps at least one post and revoked/completed batches stay terminal",
    () =>
      Effect.gen(function* () {
        const report = yield* Prove.report(ReviewBatch, {
          opaque: [
            matchesReviewToken,
            isFirstReviewDecision,
            isReviewBatchCompletedAfterDecision,
            putReviewDecision,
          ],
          source: at("src/reviews/Reviews.model.ts"),
        });

        expect(
          holdsFor(
            report,
            ["BatchHasAtLeastOnePost", "RevokedBatchStaysRevoked", "CompletedBatchStaysCompleted"],
            ["CreateReviewBatch", "RecordReviewDecision", "RevokeReviewBatch"],
          ),
        ).toEqual([]);
      }).pipe(Effect.provide(NodeServices.layer)),
    proofTimeoutMs,
  );
});
