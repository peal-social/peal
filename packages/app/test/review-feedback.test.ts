import { assert, describe, it } from "@effect/vitest";
import { PostId } from "@peal/shared/Ids";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Router } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";
import {
  mapDomainPostsViewToSamplePosts,
  toReviewBatchSummaries,
} from "../src/api/DomainRpcClient.ts";
import { App, AppMessage } from "../src/App.ts";
import { LoadReviewBatchDetailCommand } from "../src/app/AppCommands.ts";
import type { AppModel } from "../src/app/handlers/shared.ts";
import { renderMainWorkspaceRoute } from "../src/app/views/AppWorkspaceRouter.ts";
import { latestReviewAnswers, openChangeRequest } from "../src/features/publish/ReviewBatches.ts";
import { makeAppPersistenceLayer } from "../src/persistence/AppPersistence.ts";
import { AppRoute } from "../src/routes.ts";
import { ReviewBatchDetail } from "../src/state/ReviewBatchDetail.ts";
import type {
  SamplePost,
  SampleReviewBatchDecision,
  SampleWorkspace,
} from "../src/state/WorkspaceData.ts";
import {
  makeInitialWorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "../src/state/WorkspaceData.ts";
import { withLiveBrowser } from "./live-browser.ts";

const reviewBatchId = "rvb_client";
const reviewUrl = "https://app.peal.example/review/tok_synthetic";

const decision = (
  postId: string,
  answer: Partial<SampleReviewBatchDecision> = {},
): SampleReviewBatchDecision => ({
  comment: "Use the new logo",
  decidedAt: "2026-12-20T10:00:00.000Z",
  decision: "changesRequested",
  outdated: false,
  postId,
  reviewerName: "Ana Silva",
  ...answer,
});

const batchView = {
  approvedCount: 1,
  changesRequestedCount: 1,
  decidedCount: 2,
  decisions: {
    post_a: {
      commentPreview: "Use the new",
      commentTruncated: true,
      decidedAt: DateTime.makeUnsafe("2026-12-20T10:00:00Z"),
      decision: "changesRequested" as const,
      reviewerName: "Ana Silva",
      revision: 1,
    },
    post_b: {
      commentPreview: null,
      decidedAt: DateTime.makeUnsafe("2026-12-20T11:00:00Z"),
      decision: "approved" as const,
      reviewerName: "Ana Silva",
      revision: 1,
    },
  },
  expiresAt: DateTime.makeUnsafe("2026-12-30T00:00:00Z"),
  postCount: 3,
  postIds: [PostId.make("post_a"), PostId.make("post_b"), PostId.make("post_c")],
  status: "open" as const,
  title: "Week 51",
};

describe("the answers in a review link's summary", () => {
  it("don't count once the post changed, and say so", () => {
    const [summary] = toReviewBatchSummaries(
      { [reviewBatchId]: { ...batchView, answeredRevisions: { post_a: 1, post_b: 1 } } },
      { post_a: { revision: 2 }, post_b: { revision: 1 } },
      "UTC",
    );

    assert.deepInclude(summary, { approvedCount: 1, changesRequestedCount: 0, decidedCount: 1 });
    assert.deepStrictEqual(
      summary?.decisions?.map(({ outdated, postId }) => [postId, outdated]),
      [
        ["post_a", true],
        ["post_b", false],
      ],
    );
  });

  it("are left out, not zero, when the list doesn't hold them all", () => {
    const { approvedCount: _approved, changesRequestedCount: _changes, ...older } = batchView;
    const [withoutCounts] = toReviewBatchSummaries({ [reviewBatchId]: older }, {}, "UTC");
    assert.isUndefined(withoutCounts?.approvedCount);

    const { decisions: _decisions, ...stripped } = batchView;
    const [changedSince] = toReviewBatchSummaries(
      { [reviewBatchId]: { ...stripped, answeredRevisions: { post_a: 1 } } },
      { post_a: { revision: 2 } },
      "UTC",
    );
    assert.isUndefined(changedSince?.approvedCount);
  });
});

describe("a client's request on the post itself", () => {
  const batch = {
    decidedCount: 1,
    expiresAtLabel: "",
    id: "rvb",
    postCount: 1,
    status: "open" as const,
    title: "",
  };
  const requestOn = (
    answers: readonly SampleReviewBatchDecision[],
    status: SamplePost["status"] = "draft",
  ) =>
    openChangeRequest(
      latestReviewAnswers(answers.map((answer) => ({ ...batch, decisions: [answer] }))),
      { id: "post_a", status },
    );

  it("is the newest answer, whatever link it came from", () => {
    const newer = decision("post_a", {
      comment: "Shorter please",
      decidedAt: "2026-12-21T10:00:00.000Z",
    });
    assert.strictEqual(requestOn([newer, decision("post_a")])?.comment, "Shorter please");
    assert.isNull(requestOn([{ ...newer, decision: "approved" }, decision("post_a")]));
  });

  it("goes away once the post is edited or out", () => {
    assert.isNull(requestOn([decision("post_a", { outdated: true })]));
    assert.isNull(requestOn([decision("post_a")], "published"));
    assert.isNull(requestOn([decision("post_other")]));
  });
});

describe("what the networks said about a post", () => {
  const [failed, published] = mapDomainPostsViewToSamplePosts({
    post_failed: {
      previewText: "Two networks",
      scheduledAt: null,
      status: "partialFailure",
      targets: [
        {
          failureReason: "Image is larger than 8 MB",
          platform: "instagram",
          socialAccountId: "sa_ig",
          status: "failed",
        },
        {
          // A reason from an earlier try doesn't belong to a target that then went out.
          failureReason: "Old problem",
          platform: "linkedin",
          socialAccountId: "sa_li",
          status: "published",
        },
      ],
    },
    post_warned: {
      previewText: "Out with a warning",
      scheduledAt: null,
      status: "published",
      targets: [
        {
          platform: "facebook",
          socialAccountId: "sa_fb",
          status: "published",
          warnings: ["First comment failed"],
        },
      ],
    },
  });

  it("is kept per account, without what no longer applies", () => {
    assert.deepStrictEqual(failed?.deliveryNotes, [
      {
        accountId: "sa_ig",
        failureReason: "Image is larger than 8 MB",
        platform: "instagram",
        warnings: [],
      },
    ]);
    assert.deepStrictEqual(published?.deliveryNotes?.[0]?.warnings, ["First comment failed"]);
  });

  it.effect("shows on the post's row", () =>
    Effect.gen(function* () {
      assert.isDefined(failed);
      assert.isDefined(published);
      const { page } = yield* openPublish({
        posts: [failed, published],
        view: "list",
      });

      page.expect(Locator.text("Image is larger than 8 MB", { exact: false })).toExist();
      page.expect(Locator.text("Old problem", { exact: false })).toBeAbsent();
      page.expect(Locator.text("Published with warnings")).toExist();
      page.expect(Locator.text("Facebook: First comment failed")).toExist();
    }),
  );
});

const openPublish = ({
  model: patch = {},
  posts,
  reviewBatches,
  view,
}: {
  readonly model?: Partial<AppModel>;
  readonly posts: readonly SamplePost[];
  readonly reviewBatches?: SampleWorkspace["reviewBatches"];
  readonly view: "list" | "queue";
}) =>
  Effect.gen(function* () {
    const snapshot = makeInitialWorkspaceSnapshot();
    const [sample] = snapshot.workspaces;
    assert.isDefined(sample);
    const route = AppRoute.Publish({ params: { workspace: "northstar" }, search: { view } });
    const story = yield* Story.make(App, { route }).pipe(
      Effect.provide([
        Router.memory({ routes: AppRoute, url: `/northstar/publish?view=${view}` }),
        WorkspaceSnapshotQuery.layerSample,
        makeAppPersistenceLayer({ userId: "user_feedback", workspaceId: sample.id }),
      ]),
    );
    story.loaded("persistedWorkspace", snapshot);
    const workspace = {
      ...sample,
      posts: [...posts],
      ...(reviewBatches !== undefined ? { reviewBatches } : {}),
    };
    const model = {
      ...story.model,
      snapshot: { ...story.model.snapshot, workspaces: [workspace] },
      ...patch,
    };
    const Page = Html.component({
      message: AppMessage,
      model: Schema.Array(Schema.String),
      name: "PublishFeedbackProbe",
    }).make({
      init: ($) => $.set([]),
      update: ($, message) => $.set([...$.model, message._tag]),
      view: (h, sent) =>
        h.div.children(
          h.p.children(`Sent ${sent.join(", ")}`),
          renderMainWorkspaceRoute(h, {
            model,
            runtimeHostPrefix: "",
            runtimeMcpUrl: "",
            workspace,
          }),
        ),
    });

    return { page: yield* HtmlScene.make(Page, {}), story, workspaceId: sample.id };
  });

describe("the review links on the queue page", () => {
  const post = (id: string): SamplePost => {
    const sample = makeInitialWorkspaceSnapshot().workspaces[0]?.posts[0];
    assert.isDefined(sample);

    return { ...sample, id, title: `Title of ${id}` };
  };
  const summaries = toReviewBatchSummaries({ [reviewBatchId]: batchView }, {}, "UTC");
  const openBatch = (model: Partial<AppModel>, reviewBatches = summaries) =>
    openPublish({
      model,
      posts: [post("post_a"), post("post_b"), post("post_c")],
      reviewBatches,
      view: "queue",
    });

  it.effect("say how many answers of each kind they have", () =>
    Effect.gen(function* () {
      const { page } = yield* openBatch({});
      page.expect(Locator.text("1 approved")).toExist();
      page.expect(Locator.text("1 change requested")).toExist();
      page.expect(Locator.text("1 waiting")).toExist();

      const older = summaries.map(
        ({ approvedCount: _approved, changesRequestedCount: _changes, ...batch }) => batch,
      );
      const { page: olderPage } = yield* openBatch({}, older);
      olderPage.expect(Locator.text("0 approved")).toBeAbsent();
      olderPage.expect(Locator.text("0 changes requested")).toBeAbsent();
    }),
  );

  it.effect("copy and revoke without opening the answers", () =>
    Effect.gen(function* () {
      const { page } = yield* openBatch({});
      page.click(HtmlLocator.role("button", { name: "Copy link to Week 51" }));
      page.click(HtmlLocator.role("button", { name: "Revoke Week 51" }));
      page.expect(Locator.text("Sent RequestedReviewBatchLink, RevokedReviewBatch")).toExist();
      page.click(Locator.text("Week 51"));
      page
        .expect(
          Locator.text("Sent RequestedReviewBatchLink, RevokedReviewBatch, ToggledReviewBatch"),
        )
        .toExist();
    }),
  );

  it.effect("show every answer in full once they have loaded", () =>
    Effect.gen(function* () {
      const comment = "Use the new logo, and drop the second line.";
      const { page } = yield* openBatch({
        expandedReviewBatchId: reviewBatchId,
        reviewBatchDetails: {
          [reviewBatchId]: ReviewBatchDetail.Loaded({
            decisions: {
              post_a: {
                comment,
                decidedAt: "2026-12-20T10:00:00.000Z",
                decision: "changesRequested",
                reviewerName: "Ana Silva",
                revision: 1,
              },
            },
            reviewUrl,
          }),
        },
      });

      page.expect(Locator.text(comment)).toExist();
      page.expect(Locator.text("Ana Silva", { exact: false })).toExist();
      page.expect(Locator.text(reviewUrl)).toExist();
      page.expect(HtmlLocator.role("button", { name: "Title of post_c" })).toExist();
    }),
  );

  it.effect("keep the start of the answers when the rest didn't load", () =>
    Effect.gen(function* () {
      const { page } = yield* openBatch({
        expandedReviewBatchId: reviewBatchId,
        reviewBatchDetails: { [reviewBatchId]: ReviewBatchDetail.Failed() },
      });

      page.expect(Locator.text("Use the new…")).toExist();
      page.expect(Locator.text("The full answers didn't load.")).toExist();
      page.click(HtmlLocator.role("button", { name: "Try again" }));
      page.expect(Locator.text("Sent RetriedReviewBatchDetail")).toExist();
    }),
  );

  it.effect("fetch their answers and link when asked, and say what happened to the copy", () =>
    Effect.gen(function* () {
      const { story, workspaceId } = yield* openBatch({});
      const loaded = ReviewBatchDetail.Loaded({ decisions: {}, reviewUrl });

      withLiveBrowser("/northstar/publish", () => {
        story.send(AppMessage.ToggledReviewBatch({ reviewBatchId }));
        assert.strictEqual(story.model.reviewBatchDetails[reviewBatchId]?._tag, "Loading");
        story.resolve(
          LoadReviewBatchDetailCommand.make({ copyLink: false, reviewBatchId, workspaceId }),
          { copied: false, detail: ReviewBatchDetail.Failed(), error: "Offline" },
        );
        assert.strictEqual(story.model.toasts.length, 0);

        story.send(AppMessage.RequestedReviewBatchLink({ reviewBatchId }));
        story.resolve(
          LoadReviewBatchDetailCommand.make({ copyLink: true, reviewBatchId, workspaceId }),
          { copied: false, detail: loaded, error: null },
        );
        assert.strictEqual(story.model.expandedReviewBatchId, reviewBatchId);
        assert.strictEqual(story.model.toasts.at(-1)?.title, "Copy the link by hand");

        // The link is here now, so nothing is fetched to copy it.
        story.send(AppMessage.RequestedReviewBatchLink({ reviewBatchId }));
        assert.strictEqual(story.model.toasts.at(-1)?.title, "Review link copied");
      });
    }),
  );

  it.effect("don't claim a copy of a closed link", () =>
    Effect.gen(function* () {
      const { story } = yield* openBatch({});

      withLiveBrowser("/northstar/publish", () => {
        story.send(AppMessage.RequestedReviewBatchLink({ reviewBatchId }));
        story.resolve(LoadReviewBatchDetailCommand, {
          copied: false,
          detail: ReviewBatchDetail.Loaded({ decisions: {}, reviewUrl: null }),
          error: null,
        });
        assert.strictEqual(story.model.toasts.at(-1)?.title, "This link can't be copied");
      });
    }),
  );
});
