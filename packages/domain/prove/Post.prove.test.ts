import * as Prove from "@alchemy.run/domain/Prove";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { hasChangedSince, Post } from "../src/publishing/Post.aggregate.ts";
import { holdsFor, proofTimeoutMs } from "./proof.ts";

const at = (file: string) => new URL(`../${file}`, import.meta.url);

describe("Post formal SMT proofs (Prove)", () => {
  it.effect(
    "proves Post preserves non-empty draft parts and terminal published/cancelled lifecycle states",
    () =>
      Effect.gen(function* () {
        // Prove doesn't compare times, so it checks both answers of `hasChangedSince`. It translates all
        // other helpers inline (including `hasYouTubeTarget`).
        // Verdicts are `Bounded` (up to 2 items for `parts` and `CurrentActor.via.scopes`).
        const report = yield* Prove.report(Post, {
          opaque: [hasChangedSince],
          source: at("src/publishing/Post.aggregate.ts"),
        });

        // Honest Prove gaps (covered in `PublishingAndReviews.story.test.ts` and TLA-ts):
        // - `UpdatePost` -> `Unknown` ("UpdatePost has more than 4096 paths").
        // - `RecordTargetOutcome` -> `NotTranslated` (reads dynamic key `post.targets[cmd.targetId]`).
        expect(
          holdsFor(
            report,
            [
              "ExistingPostPreservesDraftParts",
              "PublishedPostStaysPublished",
              "CancelledPostStaysCancelled",
            ],
            [
              "CreatePost",
              "SubmitPostForReview",
              "ReviewPost",
              "SchedulePost",
              "StartPostPublishing",
              "RecordTargetLiveVerification",
              "CancelPost",
            ],
          ),
        ).toEqual([]);
      }).pipe(Effect.provide(NodeServices.layer)),
    proofTimeoutMs,
  );
});
