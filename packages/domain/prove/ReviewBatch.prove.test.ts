import * as Prove from "@alchemy.run/domain/Prove";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { ReviewBatch } from "../src/reviews/ReviewBatch.aggregate.ts";
import { holdsFor, proofTimeoutMs } from "./proof.ts";

const at = (file: string) => new URL(`../${file}`, import.meta.url);

describe("ReviewBatch formal SMT proofs (Prove)", () => {
  it.effect(
    "proves ReviewBatch keeps at least one post and revoked/completed batches stay terminal",
    () =>
      Effect.gen(function* () {
        // Prove checks all helpers inline with zero `opaque` overrides; verdicts are `Bounded`
        // (up to 2 items for `postIds` and `CurrentActor.via.scopes`).
        const report = yield* Prove.report(ReviewBatch, {
          source: at("src/reviews/ReviewBatch.aggregate.ts"),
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
