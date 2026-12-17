import * as Domain from "@alchemy.run/domain";
import { PostId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import { LiveVerificationState } from "@peal/shared/WebhookEvents";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import {
  requireHumanWorkspaceAccess,
  requireSystem,
  requireWorkspaceAccess,
} from "../shared/Authorization.ts";
import { HumanSessionRequired } from "../shared/Rejections.ts";
import {
  CancelPost,
  CreatePost,
  EmptyPostParts,
  EmptyPostTargets,
  PostAlreadyExists,
  PostCancelled,
  PostCannotSchedule,
  PostCreated,
  PostNotEditable,
  PostNotFound,
  PostPart,
  PostPublishingStarted,
  PostReviewed,
  PostScheduled,
  PostStatus,
  PostSubmittedForReview,
  PostTargetSpec,
  PostUpdated,
  RecordTargetLiveVerification,
  RecordTargetOutcome,
  ReviewPost,
  SchedulePost,
  StartPostPublishing,
  SubmitPostForReview,
  TargetLiveVerified,
  TargetNotFound,
  TargetOutcomeRecorded,
  TargetOutcomeStatus,
  UpdatePost,
} from "./Post.command.ts";

export const TargetDeliveryState = Schema.Struct({
  failureReason: Schema.NullOr(Schema.String),
  liveVerification: LiveVerificationState,
  permalink: Schema.NullOr(Schema.String),
  platformPostId: Schema.NullOr(Schema.String),
  spec: PostTargetSpec,
  status: TargetOutcomeStatus,
});
export type TargetDeliveryState = typeof TargetDeliveryState.Type;

export const PostState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Existing", {
    approvedByHuman: Schema.Boolean,
    idempotencyKey: Schema.NonEmptyString,
    parts: Schema.Array(PostPart),
    postId: PostId,
    round: Schema.Int,
    scheduledAt: Schema.NullOr(Schema.DateTimeUtc),
    status: PostStatus,
    targets: Schema.Record(Schema.String, TargetDeliveryState),
    timeZone: Schema.NullOr(TimeZone),
    workspaceId: WorkspaceId,
  }),
]);
export type PostState = typeof PostState.Type;

type ExistingPost = Extract<PostState, { readonly _tag: "Existing" }>;

const existingPost = (
  state: PostState,
  workspaceId: WorkspaceId,
): Effect.Effect<ExistingPost, PostNotFound> =>
  state._tag === "Existing" && state.workspaceId === workspaceId
    ? Effect.succeed(state)
    : Effect.fail(new PostNotFound());

const editableStatuses: ReadonlySet<PostStatus> = new Set([
  "draft",
  "inReview",
  "approved",
  "scheduled",
  "failed",
  "partialFailure",
]);

const buildTargetMap = (
  specs: readonly PostTargetSpec[],
): Readonly<Record<string, TargetDeliveryState>> =>
  Object.fromEntries(
    specs.map((spec) => [
      spec.targetId,
      {
        failureReason: null,
        liveVerification: "pending" as const,
        permalink: null,
        platformPostId: null,
        spec,
        status: "pending" as const,
      },
    ]),
  );

const derivePostStatus = (
  targets: Readonly<Record<string, TargetDeliveryState>>,
  targetId: string,
  nextTargetStatus: TargetOutcomeStatus,
): PostStatus => {
  let total = 0;
  let publishedCount = 0;
  let allCancelled = true;
  let hasUnconfirmed = false;

  for (const id of Object.keys(targets)) {
    const entry = targets[id];
    if (entry === undefined) {
      continue;
    }

    const status = id === targetId ? nextTargetStatus : entry.status;
    total += 1;

    if (status === "pending") {
      return "publishing";
    }

    if (status === "unconfirmed") {
      hasUnconfirmed = true;
    } else if (status === "published") {
      publishedCount += 1;
    }

    if (status !== "cancelled") {
      allCancelled = false;
    }
  }

  if (hasUnconfirmed) {
    return "unconfirmed";
  }

  if (publishedCount === total) {
    return "published";
  }

  if (publishedCount > 0) {
    return "partialFailure";
  }

  return allCancelled ? "cancelled" : "failed";
};

const hasYouTubeTarget = (targets: Readonly<Record<string, TargetDeliveryState>>): boolean => {
  for (const id of Object.keys(targets)) {
    if (targets[id]?.spec.platform === "youtube") {
      return true;
    }
  }

  return false;
};

const hasFailedTarget = (targets: Readonly<Record<string, TargetDeliveryState>>): boolean => {
  for (const id of Object.keys(targets)) {
    if (targets[id]?.status === "failed") {
      return true;
    }
  }

  return false;
};

export class Post extends Domain.Aggregate("Post", {
  commands: [
    CreatePost,
    UpdatePost,
    SubmitPostForReview,
    ReviewPost,
    SchedulePost,
    StartPostPublishing,
    RecordTargetOutcome,
    RecordTargetLiveVerification,
    CancelPost,
  ],
  decide: {
    CancelPost: Effect.fn(function* (state, cmd) {
      yield* requireWorkspaceAccess(cmd.workspaceId, "workspace:write", "workspace:write");
      const post = yield* existingPost(state, cmd.workspaceId);

      if (post.status === "cancelled" || post.status === "published") {
        return [];
      }

      return [new PostCancelled({ postId: cmd.postId, workspaceId: cmd.workspaceId })];
    }),
    CreatePost: Effect.fn(function* (state, cmd) {
      yield* requireWorkspaceAccess(cmd.workspaceId, "workspace:write", "workspace:write");

      if (state._tag !== "Absent") {
        return yield* new PostAlreadyExists();
      }

      if (cmd.parts.length === 0) {
        return yield* new EmptyPostParts();
      }

      if (cmd.targets.length === 0) {
        return yield* new EmptyPostTargets();
      }

      return [
        new PostCreated({
          idempotencyKey: cmd.idempotencyKey,
          parts: cmd.parts,
          postId: cmd.postId,
          targets: cmd.targets,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
    RecordTargetLiveVerification: Effect.fn(function* (state, cmd) {
      yield* requireSystem("record live verification results");
      const post = yield* existingPost(state, cmd.workspaceId);

      if (post.targets[cmd.targetId] === undefined) {
        return yield* new TargetNotFound();
      }

      return [
        new TargetLiveVerified({
          liveVerification: cmd.liveVerification,
          postId: cmd.postId,
          targetId: cmd.targetId,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
    RecordTargetOutcome: Effect.fn(function* (state, cmd) {
      yield* requireSystem("record post delivery outcomes");
      const post = yield* existingPost(state, cmd.workspaceId);

      const target = post.targets[cmd.targetId];

      if (target === undefined) {
        return yield* new TargetNotFound();
      }

      const nextPostStatus = derivePostStatus(post.targets, cmd.targetId, cmd.status);

      return [
        new TargetOutcomeRecorded({
          failureReason: cmd.failureReason,
          liveVerification: cmd.liveVerification,
          nextPostStatus,
          permalink: cmd.permalink,
          platform: target.spec.platform,
          platformPostId: cmd.platformPostId,
          postId: cmd.postId,
          socialAccountId: target.spec.socialAccountId,
          status: cmd.status,
          targetId: cmd.targetId,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
    ReviewPost: Effect.fn(function* (state, cmd) {
      yield* requireHumanWorkspaceAccess(
        cmd.workspaceId,
        "posts:review",
        "review or approve a post",
      );
      const post = yield* existingPost(state, cmd.workspaceId);

      if (!editableStatuses.has(post.status)) {
        return yield* new PostNotEditable();
      }

      return [
        new PostReviewed({
          comment: cmd.comment,
          decision: cmd.decision,
          postId: cmd.postId,
          reviewerName: cmd.reviewerName,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
    SchedulePost: Effect.fn(function* (state, cmd) {
      // Requires `workspace:publish`: a `workspace:write`-only AI agent can draft & request review but never publish!
      const actor = yield* requireWorkspaceAccess(
        cmd.workspaceId,
        "workspace:publish",
        "workspace:publish",
      );
      const post = yield* existingPost(state, cmd.workspaceId);

      if (
        post.status === "published" ||
        post.status === "publishing" ||
        post.status === "unconfirmed"
      ) {
        return yield* new PostCannotSchedule();
      }

      const targetsYouTube = hasYouTubeTarget(post.targets);

      // Google YouTube OAuth compliance: application-initiated (API key / MCP) YouTube writes require explicit human approval.
      if (
        targetsYouTube &&
        actor._tag === "Member" &&
        actor.via._tag !== "Session" &&
        !post.approvedByHuman
      ) {
        return yield* new HumanSessionRequired({
          action: "schedule a YouTube post without explicit human approval",
        });
      }

      const approvedByHuman =
        (actor._tag === "Member" && actor.via._tag === "Session") || post.approvedByHuman;

      return [
        new PostScheduled({
          approvedByHuman,
          postId: cmd.postId,
          scheduledAt: cmd.scheduledAt,
          timeZone: cmd.timeZone,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
    StartPostPublishing: Effect.fn(function* (state, cmd) {
      const actor = yield* requireWorkspaceAccess(
        cmd.workspaceId,
        "workspace:publish",
        "workspace:publish",
      );
      const post = yield* existingPost(state, cmd.workspaceId);

      if (
        post.status !== "scheduled" &&
        post.status !== "approved" &&
        post.status !== "failed" &&
        post.status !== "partialFailure"
      ) {
        return yield* new PostCannotSchedule();
      }

      const targetsYouTube = hasYouTubeTarget(post.targets);

      // Google YouTube OAuth compliance: any non-human-session dispatch (including System
      // scheduled workers and API/MCP agents) MUST have prior explicit human approval.
      const isHumanSession = actor._tag === "Member" && actor.via._tag === "Session";

      if (targetsYouTube && !isHumanSession && !post.approvedByHuman) {
        return yield* new HumanSessionRequired({
          action: "publish a YouTube post without explicit human approval",
        });
      }

      return [
        new PostPublishingStarted({
          postId: cmd.postId,
          round: post.round + 1,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
    SubmitPostForReview: Effect.fn(function* (state, cmd) {
      yield* requireWorkspaceAccess(cmd.workspaceId, "workspace:write", "workspace:write");
      const post = yield* existingPost(state, cmd.workspaceId);

      if (!editableStatuses.has(post.status)) {
        return yield* new PostNotEditable();
      }

      if (post.status === "inReview") {
        return [];
      }

      return [new PostSubmittedForReview({ postId: cmd.postId, workspaceId: cmd.workspaceId })];
    }),
    UpdatePost: Effect.fn(function* (state, cmd) {
      yield* requireWorkspaceAccess(cmd.workspaceId, "workspace:write", "workspace:write");
      const post = yield* existingPost(state, cmd.workspaceId);

      if (!editableStatuses.has(post.status)) {
        return yield* new PostNotEditable();
      }

      if (cmd.parts.length === 0) {
        return yield* new EmptyPostParts();
      }

      if (cmd.targets.length === 0) {
        return yield* new EmptyPostTargets();
      }

      return [
        new PostUpdated({
          parts: cmd.parts,
          postId: cmd.postId,
          targets: cmd.targets,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
  },
  evolve: {
    PostCancelled: (state) =>
      state._tag === "Existing" ? { ...state, status: "cancelled" as const } : state,
    PostCreated: (_, event) => ({
      _tag: "Existing" as const,
      approvedByHuman: false,
      idempotencyKey: event.idempotencyKey,
      parts: event.parts,
      postId: event.postId,
      round: 0,
      scheduledAt: null,
      status: "draft" as const,
      targets: buildTargetMap(event.targets),
      timeZone: null,
      workspaceId: event.workspaceId,
    }),
    PostPublishingStarted: (state, event) =>
      state._tag === "Existing"
        ? {
            ...state,
            round: event.round,
            status: "publishing" as const,
            // Reset failed targets back to pending so retry rounds do not prematurely settle
            // derivePostStatus before remaining failed targets finish executing.
            targets: hasFailedTarget(state.targets)
              ? Record.map(state.targets, (target) =>
                  target.status === "failed"
                    ? { ...target, failureReason: null, status: "pending" as const }
                    : target,
                )
              : state.targets,
          }
        : state,
    PostReviewed: (state, event) =>
      state._tag === "Existing"
        ? {
            ...state,
            approvedByHuman: event.decision === "approved",
            status: event.decision === "approved" ? ("approved" as const) : ("draft" as const),
          }
        : state,
    PostScheduled: (state, event) =>
      state._tag === "Existing"
        ? {
            ...state,
            approvedByHuman: event.approvedByHuman ?? state.approvedByHuman,
            scheduledAt: event.scheduledAt,
            status: "scheduled" as const,
            timeZone: event.timeZone,
          }
        : state,
    PostSubmittedForReview: (state) =>
      state._tag === "Existing" ? { ...state, status: "inReview" as const } : state,
    PostUpdated: (state, event) =>
      state._tag === "Existing"
        ? {
            ...state,
            approvedByHuman: false,
            parts: event.parts,
            // Preserve draft recoverability when editing a failed post, and clear "approved"
            // or "scheduled" status (along with schedule window) whenever content or targets change.
            scheduledAt:
              state.status === "scheduled" ||
              state.status === "approved" ||
              state.status === "failed" ||
              state.status === "partialFailure"
                ? null
                : state.scheduledAt,
            status:
              state.status === "failed" ||
              state.status === "partialFailure" ||
              state.status === "approved" ||
              state.status === "scheduled"
                ? ("draft" as const)
                : state.status,
            targets: buildTargetMap(event.targets),
            timeZone:
              state.status === "scheduled" ||
              state.status === "approved" ||
              state.status === "failed" ||
              state.status === "partialFailure"
                ? null
                : state.timeZone,
          }
        : state,
    TargetLiveVerified: (state, event) => {
      if (state._tag !== "Existing") {
        return state;
      }

      const existing = state.targets[event.targetId];

      return existing === undefined
        ? state
        : {
            ...state,
            targets: {
              ...state.targets,
              [event.targetId]: { ...existing, liveVerification: event.liveVerification },
            },
          };
    },
    TargetOutcomeRecorded: (state, event) => {
      if (state._tag !== "Existing") {
        return state;
      }

      const existing = state.targets[event.targetId];

      return existing === undefined
        ? state
        : {
            ...state,
            status: event.nextPostStatus,
            targets: {
              ...state.targets,
              [event.targetId]: {
                ...existing,
                failureReason: event.failureReason,
                liveVerification: event.liveVerification,
                permalink: event.permalink,
                platformPostId: event.platformPostId,
                status: event.status,
              },
            },
          };
    },
  },
  id: PostId,
  initial: { _tag: "Absent" },
  invariants: {
    ExistingPostPreservesDraftParts: (state) =>
      state._tag !== "Existing" || state.parts.length >= 1,
  },
  keyOf: (cmd) => cmd.postId,
  reply: {
    CreatePost: (state) => ({
      postId: state._tag === "Existing" ? state.postId : PostId.make("absent"),
    }),
  },
  state: PostState,
}) {}
