import * as Prove from "@alchemy.run/domain/Prove";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { RecordReviewDecisionDecision, ReviewBatch } from "../src/reviews/ReviewBatch.aggregate.ts";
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
            ["CreateReviewBatch", "RevokeReviewBatch"],
          ),
        ).toEqual([]);

        // A decision on a post also reads the post, so it is proved across both aggregates.
        const proof = yield* Prove.decisionReport(RecordReviewDecisionDecision, {
          source: at("src/reviews/ReviewBatch.aggregate.ts"),
        });
        const provedRules = proof.rules
          .filter((rule) => rule.verdict._tag === "Proved" || rule.verdict._tag === "Bounded")
          .map((rule) => rule.name);

        expect(proof.schema._tag === "Proved" || proof.schema._tag === "Bounded").toBe(true);
        expect(provedRules).toEqual(
          expect.arrayContaining([
            "ReviewBatch.BatchHasAtLeastOnePost",
            "ReviewBatch.RevokedBatchStaysRevoked",
            "ReviewBatch.CompletedBatchStaysCompleted",
          ]),
        );
      }).pipe(Effect.provide(NodeServices.layer)),
    proofTimeoutMs,
  );
});
