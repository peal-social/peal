import { Story } from "@alchemy.run/domain/Story";
import { describe, expect, it } from "@effect/vitest";
import {
  ApiKeyId,
  ConnectLinkId,
  PostId,
  PostTargetId,
  ReviewBatchId,
  SocialAccountId,
  UserId,
  WorkspaceId,
} from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { Accounts, AccountsHandlers } from "../src/accounts/Accounts.model.ts";
import { CreateConnectLink } from "../src/accounts/ConnectLink.command.ts";
import { ReconnectAlerts } from "../src/accounts/ReconnectAlerts.external.ts";
import { Post, PostState } from "../src/publishing/Post.aggregate.ts";
import {
  PostContentChanged,
  PostCreated,
  PostNotFound,
  PostScheduled,
  PostUpdated,
  ReviewPost,
  SchedulePost,
  UpdatePost,
} from "../src/publishing/Post.command.ts";
import {
  PostSummary,
  PublishDispatcher,
  Publishing,
  PublishingHandlers,
  WorkspacePosts,
} from "../src/publishing/Publishing.model.ts";
import {
  CreateReviewBatch,
  InvalidReviewToken,
  RecordReviewDecision,
  ReviewBatch,
  ReviewBatchClosed,
  ReviewBatchCreated,
  ReviewBatchRevoked,
  ReviewDecisionRecorded,
  Reviews,
  ReviewsHandlers,
  RevokeReviewBatch,
  WorkspaceReviews,
} from "../src/reviews/Reviews.model.ts";
import type { Actor } from "../src/shared/Actor.ts";
import { apiKeyMember, humanMember, visitor } from "../src/shared/Actor.ts";
import { CurrentActor } from "../src/shared/CurrentActor.context.ts";
import { Forbidden, HumanSessionRequired } from "../src/shared/Rejections.ts";
import { IssuedShareLink, ShareLinkExpiryOutOfRange } from "../src/shared/ShareLink.ts";

const wsId = WorkspaceId.make("ws_revisions");
const ownerId = UserId.make("usr_owner");
const postId = PostId.make("post_1");
const postRef = Post.ref(postId);

const targets = [
  {
    platform: "youtube" as const,
    socialAccountId: SocialAccountId.make("sa_yt"),
    targetId: PostTargetId.make("tgt_yt"),
  },
];

const createdAs = (id: PostId) =>
  new PostCreated({
    idempotencyKey: "idem_1",
    parts: [{ mediaIds: [], text: "Reviewed copy" }],
    postId: id,
    targets,
    workspaceId: wsId,
  });

const updatedTo = (revision: number) =>
  new PostUpdated({
    parts: [{ mediaIds: [], text: "Swapped copy" }],
    postId,
    revision,
    targets,
    workspaceId: wsId,
  });

const created = createdAs(postId);
const swapped = updatedTo(1);

const changed = new PostContentChanged({
  currentRevision: 1,
  reason: "This post changed after you opened it. Check the new version, then decide again.",
});

const human = humanMember(wsId, ownerId, "owner");

const agent = apiKeyMember(wsId, ownerId, "editor", ApiKeyId.make("key_1"), [
  "workspace:read",
  "workspace:write",
  "workspace:publish",
]);

const scheduledAt = DateTime.makeUnsafe("2026-12-20T12:00:00Z");

const schedule = (revision?: number) =>
  new SchedulePost({
    postId,
    ...(revision !== undefined ? { revision } : {}),
    scheduledAt,
    timeZone: TimeZone.make("UTC"),
    workspaceId: wsId,
  });

const review = (revision: number) =>
  new ReviewPost({
    comment: null,
    decision: "approved",
    postId,
    reviewerName: "Maya",
    revision,
    workspaceId: wsId,
  });

const SilentDispatcher = PublishDispatcher.toLayer(
  Effect.succeed({
    cancelScheduledPublish: () => Effect.succeed({ cancelled: true }),
    emitWebhook: () => Effect.succeed({ queued: true }),
    emitWorkspaceEvent: () => Effect.succeed({ queued: true }),
    enqueueLiveVerification: () => Effect.succeed({ queued: true }),
    enqueueScheduledPublish: () => Effect.succeed({ queued: true }),
  }),
);

const publishing = Story.make(Publishing, {
  layer: PublishingHandlers.pipe(Layer.provide(SilentDispatcher)),
});

const reviews = Story.make(Reviews, {
  layer: ReviewsHandlers.pipe(Layer.provide(SilentDispatcher)),
});

const accounts = Story.make(Accounts, {
  layer: AccountsHandlers.pipe(Layer.provide(SilentDispatcher)),
  stub: [ReconnectAlerts],
});

describe("approvals name the revision that was reviewed", () => {
  it.effect("refuses an approval of an older revision and leaves the post unapproved", () =>
    publishing(
      Story.given(postRef, created, swapped),
      Story.provide(CurrentActor, human),
      Story.when(review(0)),
      Story.rejected(changed),
      Story.provide(CurrentActor, agent),
      Story.when(schedule()),
      Story.rejected(
        new HumanSessionRequired({
          action: "schedule a YouTube post without explicit human approval",
        }),
      ),
    ),
  );

  it.effect("tells the author the new revision after an update", () =>
    publishing(
      Story.given(postRef, created),
      Story.provide(CurrentActor, agent),
      Story.when(
        new UpdatePost({
          parts: [{ mediaIds: [], text: "Swapped copy" }],
          postId,
          targets,
          workspaceId: wsId,
        }),
      ),
      Story.then(postRef, swapped),
      Story.replied({ revision: 1 }),
      Story.call(PublishDispatcher.cancelScheduledPublish, { postId, workspaceId: wsId }),
      Story.returned(PublishDispatcher.cancelScheduledPublish, { cancelled: true }),
      Story.view(WorkspacePosts, wsId, (view) => view.posts[postId]?.revision === 1),
    ),
  );

  it.effect("counts scheduling by a person as approval only for the revision they saw", () =>
    publishing(
      Story.given(postRef, created, swapped),
      Story.provide(CurrentActor, human),
      Story.when(schedule()),
      Story.rejected(
        new HumanSessionRequired({
          action: "schedule a YouTube post without explicit human approval",
        }),
      ),
      Story.when(schedule(0)),
      Story.rejected(changed),
      Story.when(schedule(1)),
      Story.then(
        postRef,
        new PostScheduled({
          approvedByHuman: true,
          postId,
          scheduledAt,
          timeZone: TimeZone.make("UTC"),
          workspaceId: wsId,
        }),
      ),
      Story.call(PublishDispatcher.enqueueScheduledPublish, { postId, workspaceId: wsId }),
      Story.returned(PublishDispatcher.enqueueScheduledPublish, { queued: true }),
      Story.call(PublishDispatcher.emitWebhook, { eventType: "post.scheduled", postId }),
      Story.returned(PublishDispatcher.emitWebhook, { queued: true }),
    ),
  );

  it.effect("refuses a review-link decision on a changed or missing post", () => {
    const batchId = ReviewBatchId.make("rvb_1");
    const missing = PostId.make("post_missing");
    const decide = (id: PostId, revision: number) =>
      new RecordReviewDecision({
        comment: null,
        decision: "approved",
        postId: id,
        reviewBatchId: batchId,
        reviewerName: "Client",
        revision,
        tokenDigest: "digest",
      });

    return reviews(
      Story.clock("2026-12-16T09:00:00Z"),
      Story.given(postRef, created, swapped),
      Story.given(
        ReviewBatch.ref(batchId),
        new ReviewBatchCreated({
          expiresAt: DateTime.makeUnsafe("2026-12-22T00:00:00Z"),
          postIds: [postId, missing],
          reviewBatchId: batchId,
          title: "Week 50",
          tokenDigest: Redacted.make("digest"),
          workspaceId: wsId,
        }),
      ),
      Story.provide(CurrentActor, visitor("digest")),
      Story.when(decide(postId, 0)),
      Story.rejected(changed),
      Story.when(decide(missing, 0)),
      Story.rejected(new PostNotFound()),
    );
  });

  it.effect("a completed batch still takes an answer for a post that changed since", () => {
    const batchId = ReviewBatchId.make("rvb_1");
    const other = PostId.make("post_2");
    const decidedAt = DateTime.makeUnsafe("2026-12-16T09:00:00Z");
    const answer = (id: PostId, revision: number) => ({
      comment: null,
      decision: "approved" as const,
      postId: id,
      reviewBatchId: batchId,
      reviewerName: "Client",
      revision,
    });
    const recorded = (
      id: PostId,
      revision: number,
      flags: { readonly completedBatch: boolean; readonly isFirstDecisionForPost: boolean },
    ) =>
      new ReviewDecisionRecorded({
        ...answer(id, revision),
        ...flags,
        decidedAt,
        workspaceId: wsId,
      });
    const decide = (id: PostId, revision: number) =>
      new RecordReviewDecision({ ...answer(id, revision), tokenDigest: "digest" });
    const changeMind = (id: PostId, revision: number) =>
      new RecordReviewDecision({
        ...answer(id, revision),
        decision: "changesRequested",
        tokenDigest: "digest",
      });

    return reviews(
      Story.clock("2026-12-16T09:00:00Z"),
      Story.given(postRef, created, swapped),
      Story.given(Post.ref(other), createdAs(other)),
      // The first post was approved before it changed, then the second answer completed the batch.
      Story.given(
        ReviewBatch.ref(batchId),
        new ReviewBatchCreated({
          expiresAt: DateTime.makeUnsafe("2026-12-22T00:00:00Z"),
          postIds: [postId, other],
          reviewBatchId: batchId,
          title: "Week 50",
          tokenDigest: Redacted.make("digest"),
          workspaceId: wsId,
        }),
        recorded(postId, 0, { completedBatch: false, isFirstDecisionForPost: true }),
        recorded(other, 0, { completedBatch: true, isFirstDecisionForPost: true }),
      ),
      Story.provide(CurrentActor, visitor("digest")),
      // The same answer again, as a second click sends it, is not refused. Another one is.
      Story.when(decide(other, 0)),
      Story.then(ReviewBatch.ref(batchId)),
      Story.when(changeMind(other, 0)),
      Story.rejected(new ReviewBatchClosed()),
      Story.when(decide(postId, 0)),
      Story.rejected(changed),
      Story.when(decide(postId, 1)),
      Story.then(
        ReviewBatch.ref(batchId),
        recorded(postId, 1, { completedBatch: true, isFirstDecisionForPost: false }),
      ),
      Story.call(PublishDispatcher.emitWorkspaceEvent, {
        event: {
          data: { decidedAt, decision: "approved", postId, reviewBatchId: batchId, revision: 1 },
          type: "review.decision_recorded",
        },
      }),
      Story.returned(PublishDispatcher.emitWorkspaceEvent, { queued: true }),
      // Once answered for the new version, it is closed again.
      Story.when(changeMind(postId, 1)),
      Story.rejected(new ReviewBatchClosed()),
      Story.provide(CurrentActor, human),
      Story.view(WorkspaceReviews, wsId, (view) => {
        expect(view.batches[batchId]).toMatchObject({
          answeredRevisions: { post_1: 1, post_2: 0 },
          decidedCount: 2,
          status: "completed",
        });
      }),
      // Revoking still ends it for good, for a post that changes later as well.
      Story.when(new RevokeReviewBatch({ reviewBatchId: batchId, workspaceId: wsId })),
      Story.then(
        ReviewBatch.ref(batchId),
        new ReviewBatchRevoked({ reviewBatchId: batchId, workspaceId: wsId }),
      ),
      Story.given(postRef, updatedTo(2)),
      Story.provide(CurrentActor, visitor("digest")),
      Story.when(decide(postId, 2)),
      Story.rejected(new ReviewBatchClosed()),
    );
  });

  it.effect("tells an outsider they have no access, not that a batch is closed", () => {
    const batchId = ReviewBatchId.make("rvb_1");
    const reviewer = UserId.make("usr_reviewer");
    const answer = {
      comment: null,
      decision: "approved" as const,
      postId,
      reviewBatchId: batchId,
      reviewerName: "Client",
      revision: 0,
    };
    const decide = new RecordReviewDecision({
      ...answer,
      decision: "changesRequested",
      tokenDigest: "digest",
    });
    const answerAs = (
      actor: Actor,
      rejection: Forbidden | InvalidReviewToken | ReviewBatchClosed,
    ) =>
      [Story.provide(CurrentActor, actor), Story.when(decide), Story.rejected(rejection)] as const;
    const noAccess = [
      ...answerAs(
        humanMember(wsId, reviewer, "editor"),
        new Forbidden({ reason: 'Role "editor" lacks "posts:review".' }),
      ),
      ...answerAs(visitor("another digest"), new InvalidReviewToken()),
      ...answerAs(humanMember(wsId, reviewer, "approver"), new ReviewBatchClosed()),
      ...answerAs(visitor("digest"), new ReviewBatchClosed()),
    ] as const;

    return reviews(
      Story.clock("2026-12-16T09:00:00Z"),
      Story.given(postRef, created),
      Story.given(
        ReviewBatch.ref(batchId),
        new ReviewBatchCreated({
          expiresAt: DateTime.makeUnsafe("2026-12-22T00:00:00Z"),
          postIds: [postId],
          reviewBatchId: batchId,
          title: "Week 50",
          tokenDigest: Redacted.make("digest"),
          workspaceId: wsId,
        }),
        new ReviewDecisionRecorded({
          ...answer,
          completedBatch: true,
          decidedAt: DateTime.makeUnsafe("2026-12-16T09:00:00Z"),
          isFirstDecisionForPost: true,
          workspaceId: wsId,
        }),
      ),
      ...noAccess,
      Story.given(
        ReviewBatch.ref(batchId),
        new ReviewBatchRevoked({ reviewBatchId: batchId, workspaceId: wsId }),
      ),
      ...noAccess,
    );
  });

  it.effect("reads posts stored before revisions existed as revision 0", () =>
    Effect.gen(function* () {
      const stored = {
        _tag: "Existing",
        approvedByHuman: false,
        idempotencyKey: "idem_old",
        parts: [{ mediaIds: [], text: "Old copy" }],
        postId: "post_old",
        round: 0,
        scheduledAt: null,
        status: "inReview",
        targets: {},
        timeZone: null,
        workspaceId: "ws_revisions",
      };
      const decoded = yield* Schema.decodeEffect(Schema.fromJsonString(PostState))(
        JSON.stringify(stored),
      );
      expect(decoded).toMatchObject({ postId: "post_old", revision: 0 });
    }),
  );

  it.effect("lists posts stored before revisions existed at revision 0", () =>
    Effect.gen(function* () {
      const stored = {
        partCount: 1,
        parts: [{ mediaIds: [], text: "Old copy" }],
        previewText: "Old copy",
        scheduledAt: null,
        status: "inReview",
        targetCount: 0,
        targets: [],
        timeZone: null,
      };
      const summary = yield* Schema.decodeEffect(Schema.fromJsonString(PostSummary))(
        JSON.stringify(stored),
      );
      expect(Schema.encodeSync(PostSummary)(summary)).toEqual({ ...stored, revision: 0 });
    }),
  );
});

describe("share links have a maximum lifetime", () => {
  const outOfRange = new ShareLinkExpiryOutOfRange({
    reason: "The link must expire in the future, at most 30 days from now.",
  });

  it.effect("refuses review and connect links that outlive it or have already expired", () => {
    const batch = (expiresAt: string) =>
      new CreateReviewBatch({
        expiresAt: DateTime.makeUnsafe(expiresAt),
        postIds: [postId],
        reviewBatchId: ReviewBatchId.make("rvb_2"),
        title: "Week 51",
        workspaceId: wsId,
      });
    const link = (expiresAt: string) =>
      new CreateConnectLink({
        allowedAdNetworks: [],
        allowedPlatforms: ["linkedin"],
        connectLinkId: ConnectLinkId.make("clk_2"),
        expiresAt: DateTime.makeUnsafe(expiresAt),
        label: "Client",
        maxUses: 1,
        workspaceId: wsId,
      });

    return Effect.all(
      [
        reviews(
          Story.clock("2026-12-16T09:00:00Z"),
          Story.provide(CurrentActor, human),
          Story.provide(IssuedShareLink, { digest: "digest" }),
          Story.when(batch("2027-01-15T09:00:00.001Z")),
          Story.rejected(outOfRange),
          Story.when(batch("2026-12-16T09:00:00Z")),
          Story.rejected(outOfRange),
        ),
        accounts(
          Story.clock("2026-12-16T09:00:00Z"),
          Story.provide(CurrentActor, human),
          Story.provide(IssuedShareLink, { digest: "digest" }),
          Story.when(link("2027-01-15T09:00:00.001Z")),
          Story.rejected(outOfRange),
          Story.when(link("2026-12-16T08:59:59Z")),
          Story.rejected(outOfRange),
        ),
      ],
      { concurrency: 1 },
    );
  });
});
