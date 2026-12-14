import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { Allowance } from "../src/Allowance/Allowance.external.ts";
import { Announcements, type Fact } from "../src/Announcements.ts";
import { ApprovalChanged } from "../src/Approval/ApprovalChanged.rejection.ts";
import { ApprovalHistory } from "../src/Approval/ApprovalHistory.view.ts";
import { Approvals } from "../src/Approval/Approvals.view.ts";
import { ApprovePost, PostApproved } from "../src/Approval/ApprovePost.command.ts";
import {
  type Approvals as Choice,
  ApprovalsChosen,
  ChooseApprovals,
} from "../src/Approval/ChooseApprovals.command.ts";
import { PostRejected, RejectPost } from "../src/Approval/RejectPost.command.ts";
import { RequestId } from "../src/Approval/Request.id.ts";
import { Settings } from "../src/Approval/Settings.aggregate.ts";
import { subjectOf } from "../src/Approval/Subject.ts";
import { digestOf } from "../src/Duplicates/Digest.ts";
import { FingerprintDropped } from "../src/Duplicates/DropFingerprint.command.ts";
import { FingerprintKept } from "../src/Duplicates/FingerprintKept.event.ts";
import { Fingerprints } from "../src/Duplicates/Fingerprints.aggregate.ts";
import { Reader } from "../src/Feeds/Reader.external.ts";
import { Likes } from "../src/FollowUps/Likes.external.ts";
import { Responder } from "../src/FollowUps/Responder.external.ts";
import { Lookups } from "../src/Lookup/Lookups.external.ts";
import { PostCreated } from "../src/Post/CreatePost.command.ts";
import { Details } from "../src/Post/Details.view.ts";
import { Files } from "../src/Post/Files.external.ts";
import { Members } from "../src/Post/Members.external.ts";
import { MemoryPostIndex } from "../src/Post/PostIndex.ts";
import {
  ApprovalRequested,
  PlanLimitReached,
  PostScheduled,
  SchedulePost,
} from "../src/Post/SchedulePost.command.ts";
import { SendPost } from "../src/Post/SendPost.command.ts";
import type { Destination } from "../src/Post/Target.ts";
import { Publishing, PublishingHandlers } from "../src/Publishing.model.ts";
import { Directory } from "../src/Rules/Directory.external.ts";
import { Reach } from "../src/Rules/Reach.external.ts";
import { Platform } from "../src/Send/Platform.external.ts";
import {
  answeredUnknown,
  as,
  at,
  author,
  contributor,
  created,
  file,
  firstCall,
  granted,
  hello,
  mastodon,
  november,
  oneTarget,
  paris,
  post,
  postId,
  reviewer,
  scheduleAt,
  scheduled,
  scheduler,
  started,
  story,
  t1,
  ws,
  standing,
  known,
  refused,
  told,
} from "./fixtures.ts";

const settings = Settings.ref(ws);
const fingerprints = Fingerprints.ref(mastodon);
const subject = subjectOf(hello, oneTarget);
const request1 = RequestId.make("post-1/approval/1");
const ten = "2026-11-30T10:00:00Z";
const reviewerId = UserId.make("reviewer-1");
const kept = (iso: string) =>
  FingerprintKept.make({ postId, digest: digestOf(hello), at: at(iso) });
const schedule = SchedulePost.make({
  postId,
  workspaceId: ws,
  when: { _tag: "Instant", at: at(ten), timeZone: paris },
  queueId: null,
});
const requestedFields = (asker: "person" | "application" = "person") => ({
  requestId: request1,
  subjectHash: subject,
  requestedBy: author,
  asker,
  schedule: scheduleAt(ten),
  revision: 1,
  slot: null,
  month: november,
  freed: { slot: null, month: null },
});
const requested = (asker: "person" | "application" = "person") =>
  ApprovalRequested.make(requestedFields(asker));
const asReviewer = as(reviewer, "reviewer-1");
const approve = ApprovePost.make({ postId, requestId: request1, subjectHash: subject });

const where = (approvals: Choice) => Story.given(settings, ApprovalsChosen.make({ approvals }));

// A post asked for at nine for ten, in a workspace that holds every post.
const waiting = [
  Story.clock("2026-11-30T09:00:00Z"),
  where("always"),
  Story.given(post, created()),
  as(scheduler),
  granted(),
  known(),
  Story.when(schedule),
  Story.then(post, requested()),
  Story.then(fingerprints, kept(ten)),
] as const;

describe("the workspace's choice", () => {
  it.effect("an admin chooses which posts wait; choosing it again records nothing", () =>
    story(
      as(["organization:update", "post:read"]),
      Story.when(ChooseApprovals.make({ workspaceId: ws, approvals: "always" })),
      Story.then(settings, ApprovalsChosen.make({ approvals: "always" })),
      Story.replied({ approvals: "always" as const }),
      Story.view(Approvals, settings, { approvals: "always" }),
      Story.when(ChooseApprovals.make({ workspaceId: ws, approvals: "always" })),
      Story.then(settings),
    ),
  );

  it.effect("a member without organization:update is refused", () =>
    story(
      as(scheduler),
      Story.when(ChooseApprovals.make({ workspaceId: ws, approvals: "always" })),
      Story.rejected(MissingPermission.make({ permission: "organization:update" })),
    ),
  );
});

describe("who waits", () => {
  it.effect(
    "where contributors wait, a member who may only write posts asks, and the post waits",
    () =>
      story(
        Story.clock("2026-11-30T09:00:00Z"),
        where("contributorsAndApplications"),
        Story.given(post, created()),
        as(contributor),
        granted(),
        known(),
        Story.when(schedule),
        Story.then(post, requested()),
        Story.then(fingerprints, kept(ten)),
      ),
  );

  it.effect("where contributors wait, a member who may schedule schedules", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      where("contributorsAndApplications"),
      Story.given(post, created()),
      as(scheduler),
      granted(),
      known(),
      Story.when(schedule),
      Story.then(post, scheduled(ten)),
      Story.then(fingerprints, kept(ten)),
    ),
  );

  it.effect("where applications wait, an API key waits whatever its member may do", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      where("contributorsAndApplications"),
      Story.given(post, created()),
      as(scheduler, "user-of-ws-1", { _tag: "ApiKey", keyId: "key-synthetic-1" }),
      granted(),
      known(),
      Story.when(schedule),
      Story.then(
        post,
        ApprovalRequested.make({
          ...requestedFields("application"),
          via: { _tag: "ApiKey", keyId: "key-synthetic-1" },
        }),
      ),
      Story.then(fingerprints, kept(ten)),
    ),
  );

  it.effect("staff acting as a member never ask for an approval", () =>
    story(
      where("always"),
      Story.given(post, created()),
      as(scheduler, "user-of-ws-1", {
        _tag: "Session",
        secondFactor: false,
        impersonatedBy: UserId.make("staff-1"),
      }),
      granted(),
      known(),
      Story.when(schedule),
      Story.rejected(MissingPermission.make({ permission: "post:schedule" })),
    ),
  );
});

describe("a post that waits", () => {
  it.effect("keeps its time, its month and no deadline: its time passes and nothing is sent", () =>
    story(
      ...waiting,
      standing("PendingApproval", 1),
      Story.view(Details, post, (state) => {
        const status = state._tag === "Created" ? state.status : undefined;
        assert.strictEqual(status?._tag, "PendingApproval");
        assert.strictEqual(status?._tag === "PendingApproval" && status.requestId, request1);
        assert.strictEqual(status?._tag === "PendingApproval" && status.subjectHash, subject);
      }),
      Story.clock("2026-11-30T10:00:30Z"),
      Story.then(post),
    ),
  );

  it.effect(
    "approving it as shown releases it in the same step: it gets its deadline and goes out",
    () =>
      story(
        ...waiting,
        asReviewer,
        Story.when(approve),
        Story.then(
          post,
          PostApproved.make({
            requestId: request1,
            subjectHash: subject,
            by: reviewerId,
            late: false,
            revision: 2,
            freed: { slot: null, month: null },
          }),
        ),
        standing("Scheduled", 2),
        Story.clock(ten),
        Story.then(post, started(2), firstCall),
        ...answeredUnknown(ten),
      ),
  );

  it.effect("a decision for another request or another subject than the post's is refused", () =>
    story(
      ...waiting,
      asReviewer,
      Story.when(
        ApprovePost.make({
          postId,
          requestId: RequestId.make("post-1/approval/0"),
          subjectHash: subject,
        }),
      ),
      Story.rejected(ApprovalChanged.make()),
      Story.when(ApprovePost.make({ postId, requestId: request1, subjectHash: "f".repeat(64) })),
      Story.rejected(ApprovalChanged.make()),
      Story.when(RejectPost.make({ postId, requestId: request1, subjectHash: "f".repeat(64) })),
      Story.rejected(ApprovalChanged.make()),
      Story.then(post),
    ),
  );

  it.effect("a member without post:approve, or staff acting as one, does not decide", () =>
    story(
      ...waiting,
      as(scheduler),
      Story.when(approve),
      Story.rejected(MissingPermission.make({ permission: "post:approve" })),
      as(reviewer, "reviewer-1", {
        _tag: "Session",
        secondFactor: false,
        impersonatedBy: UserId.make("staff-1"),
      }),
      Story.when(approve),
      Story.rejected(MissingPermission.make({ permission: "post:approve" })),
    ),
  );

  it.effect("an application never approves what an application asked for", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      where("always"),
      Story.given(post, created(), requested("application")),
      as(reviewer, "reviewer-1", { _tag: "OAuth", clientId: "client-synthetic" }),
      granted(),
      Story.when(approve),
      Story.rejected(MissingPermission.make({ permission: "post:approve" })),
    ),
  );

  it.effect(
    "approved after its time, it goes back to draft, still approved, and gives its month back",
    () =>
      story(
        ...waiting,
        Story.clock("2026-11-30T10:05:00Z"),
        asReviewer,
        Story.when(approve),
        Story.then(
          post,
          PostApproved.make({
            requestId: request1,
            subjectHash: subject,
            by: reviewerId,
            late: true,
            revision: 2,
            freed: { slot: null, month: november },
          }),
        ),
        standing("Draft", 2),
        Story.call(Allowance.release, { claimId: "post-1@2026-11", month: november }),
        Story.succeed(Allowance.release, undefined),
        Story.then(fingerprints, FingerprintDropped.make({ postId })),
        // Given a new time, the approval it holds covers it: it waits for nothing.
        as(scheduler),
        granted(),
        known(),
        Story.when(
          SchedulePost.make({
            postId,
            workspaceId: ws,
            when: { _tag: "Instant", at: at("2026-11-30T12:00:00Z"), timeZone: paris },
            queueId: null,
          }),
        ),
        Story.then(post, scheduled("2026-11-30T12:00:00Z", 3)),
        Story.then(fingerprints, kept("2026-11-30T12:00:00Z")),
      ),
  );

  it.effect(
    "in a workspace now over its plan, an approval is refused whole, and the post keeps waiting",
    () =>
      story(
        ...waiting,
        asReviewer,
        refused("overPlan"),
        Story.when(approve),
        Story.rejected(PlanLimitReached.make({ month: november, reason: "overPlan" })),
        Story.then(post),
      ),
  );

  it.effect(
    "approved late in a workspace over its plan, it still goes back to draft: nothing goes out",
    () =>
      story(
        ...waiting,
        Story.clock("2026-11-30T10:05:00Z"),
        asReviewer,
        refused("overPlan"),
        Story.when(approve),
        Story.then(
          post,
          PostApproved.make({
            requestId: request1,
            subjectHash: subject,
            by: reviewerId,
            late: true,
            revision: 2,
            freed: { slot: null, month: november },
          }),
        ),
        Story.call(Allowance.release, { claimId: "post-1@2026-11" }),
        Story.succeed(Allowance.release, undefined),
        Story.then(fingerprints, FingerprintDropped.make({ postId })),
      ),
  );

  it.effect("rejected, it goes back to draft for changes and gives back what it held", () =>
    story(
      ...waiting,
      asReviewer,
      Story.when(RejectPost.make({ postId, requestId: request1, subjectHash: subject })),
      Story.then(
        post,
        PostRejected.make({
          requestId: request1,
          by: reviewerId,
          revision: 2,
          freed: { slot: null, month: november },
        }),
      ),
      standing("Draft", 2),
      Story.call(Allowance.release, { claimId: "post-1@2026-11" }),
      Story.succeed(Allowance.release, undefined),
      Story.then(fingerprints, FingerprintDropped.make({ postId })),
      Story.clock(ten),
      Story.then(post),
    ),
  );

  it.effect(
    "rejected with what to change, the comment is kept in the post's approval history",
    () =>
      story(
        ...waiting,
        asReviewer,
        Story.when(
          RejectPost.make({
            postId,
            requestId: request1,
            subjectHash: subject,
            comment: "  Shorter, please ",
          }),
        ),
        Story.then(
          post,
          PostRejected.make({
            requestId: request1,
            by: reviewerId,
            revision: 2,
            freed: { slot: null, month: november },
            comment: "Shorter, please",
          }),
        ),
        Story.call(Allowance.release, { claimId: "post-1@2026-11" }),
        Story.succeed(Allowance.release, undefined),
        Story.then(fingerprints, FingerprintDropped.make({ postId })),
        Story.view(
          ApprovalHistory,
          post,
          (state) =>
            state.pending === null &&
            state.steps.map((step) => step._tag).join(",") === "Requested,Rejected" &&
            state.steps[1]?._tag === "Rejected" &&
            state.steps[1].comment === "Shorter, please",
        ),
      ),
  );
});

describe("a review, told to the workspace's endpoints and members", () => {
  it.effect(
    "asked, then approved: each told once, with who asked and who decided, never what the post says",
    () => {
      const announced: Array<Fact> = [];
      const recording = Layer.succeed(
        Announcements,
        Announcements.of({ announce: (fact) => Effect.sync(() => void announced.push(fact)) }),
      );
      const recorded = Story.make(Publishing, {
        layer: PublishingHandlers.pipe(
          Layer.provide(recording),
          Layer.provide(MemoryPostIndex),
          Layer.provide(told),
        ),
        stub: [
          Platform,
          Allowance,
          Files,
          Directory,
          Members,
          Reader,
          Likes,
          Responder,
          Lookups,
          Reach,
        ],
      });
      return recorded(
        ...waiting,
        asReviewer,
        Story.when(approve),
        Story.then(
          post,
          PostApproved.make({
            requestId: request1,
            subjectHash: subject,
            by: reviewerId,
            late: false,
            revision: 2,
            freed: { slot: null, month: null },
          }),
        ),
      ).pipe(
        Effect.andThen(
          Effect.sync(() => {
            assert.deepStrictEqual(
              announced.map((fact) => fact._tag),
              ["ApprovalRequested", "Approved"],
            );
            const [asked, approved] = announced;
            assert.strictEqual(asked?._tag === "ApprovalRequested" && asked.requestedBy, author);
            assert.strictEqual(approved?._tag === "Approved" && approved.decidedBy, reviewerId);
            assert.ok(
              announced.every(
                (fact) => fact.workspaceId === ws && !JSON.stringify(fact).includes("Hello"),
              ),
            );
          }),
        ),
      );
    },
  );
});

describe("YouTube requires explicit human approval for application-initiated posts", () => {
  const youtube = SocialAccountId.make("social-account-youtube");
  const videoId = MediaAssetId.make("video-1");
  const youtubeContent = {
    parts: [{ text: "Synthetic YouTube description", media: [videoId], delaySeconds: 0 }],
  };
  const youtubeTargets: ReadonlyArray<Destination> = [
    {
      targetId: t1,
      socialAccountId: youtube,
      options: {
        platform: "youtube",
        title: "Synthetic YouTube video",
        madeForKids: false,
      },
    },
  ];
  const youtubeKnown = known({
    socialAccounts: [{ socialAccountId: youtube, platform: "youtube", login: null }],
    files: [
      file("video-1", {
        type: "video/mp4",
        byteSize: 1_000_000,
        durationMs: 30_000,
        width: 1920,
        height: 1080,
      }),
    ],
  });
  const sendYouTube = SendPost.make({
    postId,
    workspaceId: ws,
    content: youtubeContent,
    targets: youtubeTargets,
    when: { _tag: "Instant", at: at(ten), timeZone: paris },
    queueId: null,
    allowDuplicate: false,
  });
  const youtubeSubject = subjectOf(sendYouTube.content, sendYouTube.targets);
  const youtubeFingerprints = Fingerprints.ref(youtube);
  const youtubeKept = FingerprintKept.make({
    postId,
    digest: digestOf(sendYouTube.content),
    at: at(ten),
  });
  const mcpOrigin = { _tag: "Application" as const, clientId: "mcp-synthetic" };
  const webOrigin = { _tag: "Web" as const };
  const holdVideo = [
    Story.call(Files.hold, {
      assetId: videoId,
      workspaceId: ws,
      postId,
      occurrence: "Post/post-1:2",
    }),
    Story.succeed(Files.hold, undefined),
  ] as const;

  it.effect(
    "holds a YouTube post sent via API key or OAuth/MCP even when workspace approvals are never, until a human approves it",
    () =>
      story(
        Story.clock("2026-11-30T09:00:00Z"),
        as(scheduler, "user-of-ws-1", { _tag: "OAuth", clientId: "mcp-synthetic" }),
        granted(),
        youtubeKnown,
        Story.when(sendYouTube),
        Story.then(
          post,
          PostCreated.make({
            workspaceId: ws,
            authorId: author,
            content: sendYouTube.content,
            targets: sendYouTube.targets,
            via: mcpOrigin,
          }),
          ApprovalRequested.make({
            requestId: request1,
            subjectHash: youtubeSubject,
            requestedBy: author,
            asker: "application",
            schedule: scheduleAt(ten),
            revision: 1,
            slot: null,
            month: november,
            freed: { slot: null, month: null },
            via: mcpOrigin,
          }),
        ),
        Story.then(youtubeFingerprints, youtubeKept),
        standing("PendingApproval", 1),
        ...holdVideo,
        // An application cannot approve its own YouTube post.
        as(reviewer, "reviewer-1", { _tag: "OAuth", clientId: "mcp-synthetic" }),
        Story.when(ApprovePost.make({ postId, requestId: request1, subjectHash: youtubeSubject })),
        Story.rejected(MissingPermission.make({ permission: "post:approve" })),
        // A human member in a session approves it and releases it for scheduling.
        asReviewer,
        Story.when(ApprovePost.make({ postId, requestId: request1, subjectHash: youtubeSubject })),
        Story.then(
          post,
          PostApproved.make({
            requestId: request1,
            subjectHash: youtubeSubject,
            by: reviewerId,
            late: false,
            revision: 2,
            freed: { slot: null, month: null },
          }),
        ),
        standing("Scheduled", 2),
      ),
  );

  it.effect("allows a human in a browser session to schedule a YouTube post directly", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      as(scheduler, "user-of-ws-1", { _tag: "Session", secondFactor: false }),
      granted(),
      youtubeKnown,
      Story.when(sendYouTube),
      Story.then(
        post,
        PostCreated.make({
          workspaceId: ws,
          authorId: author,
          content: sendYouTube.content,
          targets: sendYouTube.targets,
          via: webOrigin,
        }),
        PostScheduled.make({
          schedule: scheduleAt(ten),
          revision: 1,
          slot: null,
          month: november,
          freed: { slot: null, month: null },
          scheduledBy: author,
          via: webOrigin,
        }),
      ),
      Story.then(youtubeFingerprints, youtubeKept),
      standing("Scheduled", 1),
      ...holdVideo,
    ),
  );
});
