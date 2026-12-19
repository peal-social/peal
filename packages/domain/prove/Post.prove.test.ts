import * as Prove from "@alchemy.run/domain/Prove";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  buildTargetMap,
  cancelPendingTargets,
  hasTarget,
  hasYouTubeTarget,
  Post,
  resetFailedTargetsToPending,
  setTargetLiveVerification,
  setTargetOutcome,
} from "../src/publishing/Post.aggregate.ts";
import { holdsFor, proofTimeoutMs } from "./proof.ts";

const at = (file: string) => new URL(`../${file}`, import.meta.url);

describe("Post formal SMT proofs (Prove)", () => {
  it.effect(
    "proves Post preserves non-empty draft parts and terminal published/cancelled lifecycle states",
    () =>
      Effect.gen(function* () {
        const report = yield* Prove.report(Post, {
          opaque: [
            buildTargetMap,
            cancelPendingTargets,
            hasTarget,
            hasYouTubeTarget,
            resetFailedTargetsToPending,
            setTargetLiveVerification,
            setTargetOutcome,
          ],
          source: at("src/publishing/Post.aggregate.ts"),
        });

        // Note:
        // - `UpdatePost` expands 6 editable `PostStatus` variants × `PostPart[]` × `PostTargetSpec[]` × actor
        //   space (>4096 paths, exceeding Prove's MAX_PATHS=4096), just like `ConnectSocialAccount`.
        // - `RecordTargetOutcome` inspects dynamic keys on `Schema.Record(Schema.String, TargetDeliveryState)`
        //   to resolve target platform/socialAccountId and compute `nextPostStatus`, which Prove models as opaque.
        // Both commands are exhaustively covered in `PublishingAndReviews.story.test.ts`.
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
