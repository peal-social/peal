import { predict } from "@alchemy.run/domain/Aggregate";
import { describe, expect, it } from "@effect/vitest";
import {
  apiKeyMember,
  CurrentActor,
  humanMember,
  Peal,
  RecordReviewDecision,
  ReviewBatch,
  visitor,
} from "@peal/domain";
import type { Actor, ReviewBatchState } from "@peal/domain";
import { ApiKeyId, PostId, ReviewBatchId, UserId, WorkspaceId } from "@peal/shared/Ids";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Redacted from "effect/Redacted";

const now = DateTime.makeUnsafe("2027-01-01T00:00:00.000Z");
const as = (actor: Actor) => ({ context: Context.make(CurrentActor, actor), now });

/** A state no decision may look at. */
const untouchable = new Proxy(
  {},
  {
    get: (_, property) => {
      throw new Error(`the decision read state.${String(property)} before authorizing`);
    },
  },
);

describe("authorization in the aggregates", () => {
  // A resend is authorized by running the decision again on the current state. That only works
  // when the caller is judged before the state is, or "already done" would hide a refusal.
  // Recording a review is the exception: the batch itself says who may review it.
  const outsider = apiKeyMember(
    WorkspaceId.make("ws_other"),
    UserId.make("usr_other"),
    "owner",
    ApiKeyId.make("key_other"),
    ["workspace:read"],
  );
  const commands = Peal.aggregates.flatMap((aggregate) =>
    aggregate.definition.commands
      .filter((command) => command.tag !== "RecordReviewDecision")
      .map((command) => [command.tag, aggregate] as const),
  );

  it.each(commands)("%s refuses an outsider before it reads any state", (tag, aggregate) => {
    const command = { _tag: tag, row: {}, workspaceId: "ws_mine" };
    const outcome = predict(aggregate, untouchable, command, as(outsider));

    expect(outcome._tag).toBe("Rejected");
    if (outcome._tag === "Rejected") {
      expect(["Forbidden", "HumanSessionRequired"]).toContain(outcome.rejection._tag);
    }
  });
});

describe("a finished review batch", () => {
  const workspaceId = WorkspaceId.make("ws_review");
  const reviewBatchId = ReviewBatchId.make("rvb_1");
  const postId = PostId.make("post_1");
  const finished: ReviewBatchState = {
    _tag: "Active",
    decisions: {},
    expiresAt: DateTime.makeUnsafe("2028-01-01T00:00:00.000Z"),
    postIds: [postId],
    reviewBatchId,
    status: "completed",
    title: "Review",
    tokenDigest: Redacted.make("digest"),
    workspaceId,
  };
  const outcomeFor = (actor: Actor) => {
    const outcome = ReviewBatch.predict(
      finished,
      new RecordReviewDecision({
        comment: null,
        decision: "approved",
        postId,
        reviewBatchId,
        reviewerName: "Reviewer",
        tokenDigest: "digest",
      }),
      as(actor),
    );

    return outcome._tag === "Rejected" ? outcome.rejection._tag : outcome._tag;
  };

  it("still tells an outsider they have no access, not that it is closed", () => {
    const reviewer = UserId.make("usr_reviewer");

    expect(outcomeFor(humanMember(workspaceId, reviewer, "editor"))).toBe("Forbidden");
    expect(outcomeFor(visitor("another digest"))).toBe("InvalidReviewToken");
    expect(outcomeFor(humanMember(workspaceId, reviewer, "approver"))).toBe("ReviewBatchClosed");
    expect(outcomeFor(visitor("digest"))).toBe("ReviewBatchClosed");
  });
});
