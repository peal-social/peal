import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { UiSchema } from "effect/ui";
import { Html, HtmlServer } from "effect/ui/html";
import {
  evaluateComposerDraft,
  makeDefaultComposerDraft,
} from "../src/features/composer/ComposerView.ts";
import { externalReviewView } from "../src/features/review/ExternalReviewView.ts";
import { firstFreeQueueDay } from "../src/state/QueueDays.ts";
import type { SampleReviewDecision } from "../src/state/WorkspaceData.ts";
import { makeInitialWorkspaceSnapshot } from "../src/state/WorkspaceData.ts";

const ProbeMessage = UiSchema.TaggedEnum({ Noop: {} });

const [northstar] = makeInitialWorkspaceSnapshot().workspaces;

const evaluateDraft = (change: { readonly mediaIds?: string[]; readonly text?: string }) => {
  assert.isDefined(northstar);

  return evaluateComposerDraft(
    {
      ...makeDefaultComposerDraft(northstar.connections),
      platforms: ["bluesky"],
      ...change,
    },
    [],
    true,
    northstar.connections,
  );
};

const renderReview = (decisions: readonly SampleReviewDecision[]) => {
  assert.isDefined(northstar);
  const posts = northstar.posts
    .slice(0, 2)
    .map((post, index) => ({ ...post, id: `post_${String(index)}`, status: "inReview" as const }));

  const ReviewPage = Html.component({
    message: ProbeMessage,
    model: Schema.Null,
    name: "ReviewPageHarness",
  }).make({
    init: () => null,
    update: { Noop: ($) => $.model },
    view: (h) =>
      externalReviewView(h, {
        commentDrafts: {},
        decisions,
        onChangeComment: () => ProbeMessage.Noop(),
        onChangeReviewerName: () => ProbeMessage.Noop(),
        onRecordDecision: () => ProbeMessage.Noop(),
        posts,
        reviewerName: "Dana Sterling",
        title: "Northstar",
        token: "tok_review",
      }),
  });

  return HtmlServer.renderToHtml(ReviewPage, {}).pipe(Effect.map(({ html }) => html));
};

const answer = (
  postId: string,
  decision: SampleReviewDecision["decision"],
): SampleReviewDecision => ({
  comment: "",
  decidedAt: decision === "pending" ? null : "Dec 16, 2026",
  decision,
  postId,
  reviewerName: decision === "pending" ? null : "Dana Sterling",
});

describe("Found by walking through the running app", () => {
  it("keeps a post with nothing in it from being scheduled", () => {
    const empty = evaluateDraft({ text: "  \n" });
    assert.isTrue(empty.isEmpty);
    assert.isTrue(empty.hasBlockingIssues);

    assert.isFalse(evaluateDraft({ text: "Hello" }).isEmpty);
  });

  it("counts an attached file even while the media library hasn't loaded", () => {
    assert.isFalse(evaluateDraft({ mediaIds: ["med_unloaded"], text: "" }).isEmpty);
  });

  it("starts the slot form on the first day without a slot at that time", () => {
    const slots = [
      { dayOfWeek: 1, time: "09:00" },
      { dayOfWeek: 2, time: "09:00" },
      { dayOfWeek: 3, time: "12:00" },
    ];

    assert.strictEqual(firstFreeQueueDay(slots, "09:00"), 3);
    assert.strictEqual(firstFreeQueueDay(slots, "10:00"), 1);
  });

  it.effect("stops offering an answer once every post of a review has one", () =>
    Effect.gen(function* () {
      const open = yield* renderReview([answer("post_0", "approved"), answer("post_1", "pending")]);
      assert.include(open, "Request changes");

      const closed = yield* renderReview([
        answer("post_0", "approved"),
        answer("post_1", "changesRequested"),
      ]);
      assert.include(closed, "Every post has an answer");
      assert.notInclude(closed, "Request changes");
    }),
  );
});
