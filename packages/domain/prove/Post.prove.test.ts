import * as Prove from "@alchemy.run/domain/Prove";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  hasChangedSince,
  humanApprovalRequiredAction,
  isApprovedByPerson,
  isSavedDraft,
  Post,
  requiresHumanApprovalForTargets,
} from "../src/publishing/Post.aggregate.ts";
import { holdsFor, proofTimeoutMs } from "./proof.ts";

const at = (file: string) => new URL(`../${file}`, import.meta.url);

describe("Post formal SMT proofs (Prove)", () => {
  it.effect(
    "proves Post preserves non-empty draft parts and terminal published/cancelled lifecycle states",
    () =>
      Effect.gen(function* () {
        // Prove doesn't compare times, so it checks both answers of `hasChangedSince`, and checks
        // both answers of `requiresHumanApprovalForTargets` to avoid expanding the 8-platform
        // options union across the targets map.
        // Verdicts are `Bounded` (up to 2 items for `parts` and `CurrentActor.via.scopes`).
        const report = yield* Prove.report(Post, {
          opaque: [
            hasChangedSince,
            humanApprovalRequiredAction,
            isApprovedByPerson,
            isSavedDraft,
            requiresHumanApprovalForTargets,
          ],
          source: at("src/publishing/Post.aggregate.ts"),
        });

        // Honest Prove gaps (covered in `PublishingAndReviews.story.test.ts` and TLA-ts):
        // - `UpdatePost` -> `Unknown` ("UpdatePost has more than 4096 paths").
        // - `SchedulePost` -> `Unknown`, since it tells a repeated schedule from a new one. It took 3810
        //   paths before, and comparing two schedules takes about 1000 more. With a higher limit all
        //   three rules are proved, and `RepeatedCommands.story.test.ts` covers each refused state.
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
