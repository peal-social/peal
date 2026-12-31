import * as Domain from "@alchemy.run/domain";
import { PostId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import type { FinishedWebhookTarget } from "@peal/shared/WebhookEvents";
import {
  LiveVerificationState,
  maxTargetFailureReasonLength,
  maxTargetWarningLength,
  maxTargetWarnings,
} from "@peal/shared/WebhookEvents";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import {
  requireHumanWorkspaceAccess,
  requireSystem,
  requireWorkspaceAccess,
} from "../shared/Authorization.ts";
import { Forbidden, HumanSessionRequired } from "../shared/Rejections.ts";
import {
  CancelPost,
  CreatePost,
  EmptyPostParts,
  EmptyPostTargets,
  PostAlreadyExists,
  PostCancelled,
  PostCannotSchedule,
  PostContentChanged,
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
  PostTitle,
  PostUpdated,
  RecordTargetLiveVerification,
  RecordTargetOutcome,
  RetryTarget,
  ReviewPost,
  SchedulePost,
  StartPostPublishing,
  StoredPostRevision,
  SubmitPostForReview,
  TargetLiveVerified,
  TargetNotFound,
  TargetNotRetryable,
  TargetOutcomeRecorded,
  TargetOutcomeStatus,
  TargetRetried,
  UpdatePost,
} from "./Post.command.ts";

export const TargetDeliveryState = Schema.Struct({
  failureReason: Schema.NullOr(Schema.String),
  liveVerification: LiveVerificationState,
  permalink: Schema.NullOr(Schema.String),
  platformPostId: Schema.NullOr(Schema.String),
  spec: PostTargetSpec,
  status: TargetOutcomeStatus,
  warnings: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type TargetDeliveryState = typeof TargetDeliveryState.Type;

export const PostState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Existing", {
    approvedByHuman: Schema.Boolean,
    idempotencyKey: Schema.NonEmptyString,
    parts: Schema.Array(PostPart),
    postId: PostId,
    revision: StoredPostRevision,
    round: Schema.Int,
    scheduledAt: Schema.NullOr(Schema.DateTimeUtc),
    status: PostStatus,
    targets: Schema.Record(Schema.String, TargetDeliveryState),
    timeZone: Schema.NullOr(TimeZone),
    title: Schema.optionalKey(PostTitle),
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

/** Refuses an approval given for content that has changed since. */
export const requireReviewedRevision = (
  post: { readonly revision: number },
  reviewed: number,
): Effect.Effect<void, PostContentChanged> =>
  post.revision === reviewed
    ? Effect.void
    : Effect.fail(
        new PostContentChanged({
          currentRevision: post.revision,
          reason:
            "This post changed after you opened it. Check the new version, then decide again.",
        }),
      );

interface PostVersion {
  readonly revision: number;
  readonly scheduledAt: DateTime.Utc | null;
}

/** Whether a post was edited, or scheduled for another time, after the caller read it. */
export const hasChangedSince = (post: PostVersion, read: PostVersion | undefined): boolean =>
  read !== undefined &&
  (read.revision !== post.revision ||
    (post.scheduledAt === null || read.scheduledAt === null
      ? post.scheduledAt !== read.scheduledAt
      : DateTime.toEpochMillis(post.scheduledAt) !== DateTime.toEpochMillis(read.scheduledAt)));

const editableStatuses: ReadonlySet<PostStatus> = new Set([
  "draft",
  "inReview",
  "approved",
  "scheduled",
  "failed",
  "partialFailure",
]);

export const buildTargetMap = (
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

const targetAccountKey = (platform: string, socialAccountId: string): string =>
  `${platform}:${socialAccountId}`;

/**
 * Matches incoming `UpdatePost` targets against existing published targets first by exact
 * `(targetId, platform, socialAccountId)` and then by `(platform, socialAccountId)` fallback
 * (consuming each existing published target at most once) so reordering or removing failed
 * sibling targets never resets an already-published target back to `pending`.
 */
export const matchPublishedTargetsOnPostUpdate = <T>(
  existingTargets: readonly T[],
  incomingSpecs: readonly PostTargetSpec[],
  readMeta: (item: T) => {
    readonly platform: string;
    readonly socialAccountId: string;
    readonly status: TargetOutcomeStatus | undefined;
    readonly targetId: string;
  },
): ReadonlyArray<readonly [PostTargetSpec, T | undefined]> => {
  const publishedExisting: Array<{
    readonly accountKey: string;
    readonly index: number;
    readonly item: T;
    readonly targetId: string;
  }> = [];

  for (const [index, item] of existingTargets.entries()) {
    const meta = readMeta(item);
    if (meta.status === "published") {
      publishedExisting.push({
        accountKey: targetAccountKey(meta.platform, meta.socialAccountId),
        index,
        item,
        targetId: meta.targetId,
      });
    }
  }

  const byTargetId = new Map<string, (typeof publishedExisting)[number]>();
  for (const entry of publishedExisting) {
    byTargetId.set(entry.targetId, entry);
  }

  const consumedIndices = new Set<number>();
  const exactMatches: Array<T | undefined> = incomingSpecs.map((spec) => {
    const incomingAccountKey = targetAccountKey(spec.platform, spec.socialAccountId);
    const exact = byTargetId.get(spec.targetId);
    if (
      exact !== undefined &&
      exact.accountKey === incomingAccountKey &&
      !consumedIndices.has(exact.index)
    ) {
      consumedIndices.add(exact.index);
      return exact.item;
    }

    return undefined;
  });

  return incomingSpecs.map((spec, index) => {
    const exact = exactMatches[index];
    if (exact !== undefined) {
      return [spec, exact] as const;
    }

    const incomingAccountKey = targetAccountKey(spec.platform, spec.socialAccountId);
    const byAccount = publishedExisting.find(
      (entry) => !consumedIndices.has(entry.index) && entry.accountKey === incomingAccountKey,
    );
    if (byAccount !== undefined) {
      consumedIndices.add(byAccount.index);
      return [spec, byAccount.item] as const;
    }

    return [spec, undefined] as const;
  });
};

export const mergeTargetsOnPostUpdate = (
  existingTargets: Readonly<Record<string, TargetDeliveryState>>,
  specs: readonly PostTargetSpec[],
): Readonly<Record<string, TargetDeliveryState>> =>
  Record.fromEntries(
    matchPublishedTargetsOnPostUpdate(Object.values(existingTargets), specs, (item) => ({
      platform: item.spec.platform,
      socialAccountId: item.spec.socialAccountId,
      status: item.status,
      targetId: item.spec.targetId,
    })).map(([spec, matched]): readonly [string, TargetDeliveryState] => {
      if (matched !== undefined) {
        return [
          spec.targetId,
          {
            ...matched,
            spec: { ...matched.spec, targetId: spec.targetId },
          },
        ];
      }

      return [
        spec.targetId,
        {
          failureReason: null,
          liveVerification: "pending" as const,
          permalink: null,
          platformPostId: null,
          spec,
          status: "pending" as const,
        },
      ];
    }),
  );

const allTargetsPublished = (targets: Readonly<Record<string, TargetDeliveryState>>): boolean => {
  const values = Object.values(targets);
  return values.length > 0 && values.every((target) => target.status === "published");
};

export const hasTarget = (
  targets: Readonly<Record<string, TargetDeliveryState>>,
  targetId: string,
): boolean => targets[targetId] !== undefined;

export const cancelPendingTargets = (
  targets: Readonly<Record<string, TargetDeliveryState>>,
): Readonly<Record<string, TargetDeliveryState>> =>
  Record.map(targets, (target) =>
    target.status === "pending" ? { ...target, status: "cancelled" as const } : target,
  );

export const resetFailedTargetsToPending = (
  targets: Readonly<Record<string, TargetDeliveryState>>,
): Readonly<Record<string, TargetDeliveryState>> =>
  hasFailedTarget(targets)
    ? Record.map(targets, (target) => {
        if (target.status !== "failed") {
          return target;
        }
        const { warnings: _warnings, ...rest } = target;

        return { ...rest, failureReason: null, status: "pending" as const };
      })
    : targets;

export const resetTargetToPending = (
  targets: Readonly<Record<string, TargetDeliveryState>>,
  targetId: string,
): Readonly<Record<string, TargetDeliveryState>> => {
  const existing = targets[targetId];
  if (existing === undefined) {
    return targets;
  }

  const { warnings: _warnings, ...rest } = existing;

  return {
    ...targets,
    [targetId]: { ...rest, failureReason: null, status: "pending" as const },
  };
};

export const setTargetLiveVerification = (
  targets: Readonly<Record<string, TargetDeliveryState>>,
  targetId: string,
  liveVerification: LiveVerificationState,
): Readonly<Record<string, TargetDeliveryState>> => {
  const existing = targets[targetId];

  return existing === undefined
    ? targets
    : {
        ...targets,
        [targetId]: { ...existing, liveVerification },
      };
};

export const setTargetOutcome = (
  targets: Readonly<Record<string, TargetDeliveryState>>,
  event: TargetOutcomeRecorded,
): Readonly<Record<string, TargetDeliveryState>> => {
  const existing = targets[event.targetId];
  if (existing === undefined) {
    return targets;
  }

  const { warnings: _previousWarnings, ...rest } = existing;
  const hasWarnings = event.warnings !== undefined && Array.isReadonlyArrayNonEmpty(event.warnings);

  return {
    ...targets,
    [event.targetId]: {
      ...rest,
      failureReason: event.failureReason,
      liveVerification: event.liveVerification,
      permalink: event.permalink,
      platformPostId: event.platformPostId,
      status: event.status,
      ...(hasWarnings ? { warnings: event.warnings } : {}),
    },
  };
};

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

export const hasYouTubeTarget = (
  targets: Readonly<Record<string, TargetDeliveryState>>,
): boolean => {
  for (const id of Object.keys(targets)) {
    if (targets[id]?.spec.platform === "youtube") {
      return true;
    }
  }

  return false;
};

export const hasTikTokDirectPostTarget = (
  targets: Readonly<Record<string, TargetDeliveryState>>,
): boolean => {
  for (const id of Object.keys(targets)) {
    const spec = targets[id]?.spec;
    if (
      spec?.platform === "tiktok" &&
      !(spec.options?.platform === "tiktok" && spec.options.deliveryMode === "draftInbox")
    ) {
      return true;
    }
  }

  return false;
};

const targetRequiresHumanApproval = (spec: PostTargetSpec): boolean =>
  spec.platform === "youtube" ||
  (spec.platform === "tiktok" &&
    !(spec.options?.platform === "tiktok" && spec.options.deliveryMode === "draftInbox"));

const normalizeFailureReason = (reason: string | null): string | null =>
  reason === null ? null : reason.slice(0, maxTargetFailureReasonLength);

const normalizeTargetWarnings = (
  warnings: readonly string[] | undefined,
): readonly string[] | undefined => {
  if (warnings === undefined || Array.isReadonlyArrayEmpty(warnings)) {
    return undefined;
  }

  const normalized = warnings
    .map((warning) => warning.trim().slice(0, maxTargetWarningLength))
    .filter((warning) => warning.length > 0)
    .slice(0, maxTargetWarnings);

  return Array.isReadonlyArrayNonEmpty(normalized) ? normalized : undefined;
};

/**
 * Whether any target on the post requires prior explicit human approval (YouTube OAuth compliance
 * or TikTok Direct Post UX guidelines).
 */
export const requiresHumanApprovalForTargets = (
  targets: Readonly<Record<string, TargetDeliveryState>>,
): boolean => hasYouTubeTarget(targets) || hasTikTokDirectPostTarget(targets);

/**
 * Returns the `HumanSessionRequired` action message for a post targeting YouTube or TikTok Direct Post.
 */
export const humanApprovalRequiredAction = (
  targets: Readonly<Record<string, TargetDeliveryState>>,
  verb: "schedule" | "publish",
): string =>
  hasYouTubeTarget(targets)
    ? `${verb} a YouTube post without explicit human approval`
    : `${verb} a TikTok direct post without explicit human approval`;

const hasFailedTarget = (targets: Readonly<Record<string, TargetDeliveryState>>): boolean => {
  for (const id of Object.keys(targets)) {
    if (targets[id]?.status === "failed") {
      return true;
    }
  }

  return false;
};

/**
 * Resets approved, scheduled, failed, or partially failed posts back to `"draft"`
 * (clearing schedule window and time zone) whenever post content or targets change.
 */
export const resetStatusOnPostUpdate = <
  T extends {
    readonly scheduledAt: DateTime.Utc | null;
    readonly status: PostStatus;
    readonly timeZone?: TimeZone | null | undefined;
  },
>(
  current: T,
): T =>
  current.status === "scheduled" ||
  current.status === "approved" ||
  current.status === "failed" ||
  current.status === "partialFailure"
    ? {
        ...current,
        scheduledAt: null,
        status: "draft" as const,
        timeZone: null,
      }
    : current;

/**
 * Whether a save would leave a post as it is. Saving also takes back an approval or a schedule, so
 * a post that has one is never the same afterwards.
 */
export const isSavedDraft = (
  post: ExistingPost,
  { parts, targets, title }: Pick<UpdatePost, "parts" | "targets" | "title">,
): boolean =>
  (post.status === "draft" || post.status === "inReview") &&
  !post.approvedByHuman &&
  (title === undefined || title === post.title) &&
  Equal.equals(post.parts, parts) &&
  Equal.equals(
    Object.values(post.targets).map(({ spec }) => spec),
    targets,
  );

/** Whether a post already waits for this very time, with the same approval. */
export const isScheduledAs = (
  post: ExistingPost,
  schedule: Pick<ExistingPost, "approvedByHuman" | "scheduledAt" | "timeZone">,
): boolean =>
  post.status === "scheduled" &&
  post.approvedByHuman === schedule.approvedByHuman &&
  post.timeZone === schedule.timeZone &&
  Equal.equals(post.scheduledAt, schedule.scheduledAt);

/** Whether a person approved a post, and nothing took that back since. */
export const isApprovedByPerson = (post: ExistingPost): boolean =>
  post.status === "approved" && post.approvedByHuman;

export class Post extends Domain.Aggregate("Post", {
  commands: [
    CreatePost,
    UpdatePost,
    SubmitPostForReview,
    ReviewPost,
    SchedulePost,
    StartPostPublishing,
    RetryTarget,
    RecordTargetOutcome,
    RecordTargetLiveVerification,
    CancelPost,
  ],
  decide: {
    CancelPost: Effect.fn(function* (state, command) {
      yield* requireWorkspaceAccess(command.workspaceId, "workspace:write", "workspace:write");
      const post = yield* existingPost(state, command.workspaceId);

      if (post.status === "cancelled" || post.status === "published") {
        return [];
      }

      if (post.status === "publishing") {
        return yield* new Forbidden({
          reason: "Cannot cancel a post while publishing is in progress.",
        });
      }

      return [new PostCancelled({ postId: command.postId, workspaceId: command.workspaceId })];
    }),
    CreatePost: Effect.fn(function* (state, command) {
      yield* requireWorkspaceAccess(command.workspaceId, "workspace:write", "workspace:write");

      if (state._tag !== "Absent") {
        return yield* new PostAlreadyExists();
      }

      if (command.parts.length === 0) {
        return yield* new EmptyPostParts();
      }

      if (command.targets.length === 0) {
        return yield* new EmptyPostTargets();
      }

      return [
        new PostCreated({
          idempotencyKey: command.idempotencyKey,
          parts: command.parts,
          postId: command.postId,
          targets: command.targets,
          ...(command.title !== undefined ? { title: command.title } : {}),
          workspaceId: command.workspaceId,
        }),
      ];
    }),
    RecordTargetLiveVerification: Effect.fn(function* (state, command) {
      yield* requireSystem("record live verification results");
      const post = yield* existingPost(state, command.workspaceId);

      if (!hasTarget(post.targets, command.targetId)) {
        return yield* new TargetNotFound();
      }

      return [
        new TargetLiveVerified({
          liveVerification: command.liveVerification,
          postId: command.postId,
          targetId: command.targetId,
          workspaceId: command.workspaceId,
        }),
      ];
    }),
    RecordTargetOutcome: Effect.fn(function* (state, command) {
      yield* requireSystem("record post delivery outcomes");
      const post = yield* existingPost(state, command.workspaceId);

      const target = post.targets[command.targetId];

      if (target === undefined) {
        return yield* new TargetNotFound();
      }

      // Guard terminal posts and already-terminal targets from stale or out-of-order outcomes.
      if (
        post.status !== "publishing" ||
        target.status === "published" ||
        target.status === "cancelled"
      ) {
        return [];
      }

      const nextPostStatus = derivePostStatus(post.targets, command.targetId, command.status);
      const isSettled =
        nextPostStatus === "published" ||
        nextPostStatus === "failed" ||
        nextPostStatus === "partialFailure" ||
        nextPostStatus === "unconfirmed";

      const failureReason = normalizeFailureReason(command.failureReason);
      const warnings = normalizeTargetWarnings(command.warnings);

      const baseEvent = new TargetOutcomeRecorded({
        failureReason,
        liveVerification: command.liveVerification,
        nextPostStatus,
        permalink: command.permalink,
        platform: target.spec.platform,
        platformPostId: command.platformPostId,
        postId: command.postId,
        round: post.round,
        socialAccountId: target.spec.socialAccountId,
        status: command.status,
        targetId: command.targetId,
        ...(warnings !== undefined ? { warnings } : {}),
        workspaceId: command.workspaceId,
      });

      if (!isSettled) {
        return [baseEvent];
      }

      const nextTargets = setTargetOutcome(post.targets, baseEvent);
      const settledTargets: FinishedWebhookTarget[] = [];
      for (const entry of Object.values(nextTargets)) {
        if (entry.status === "pending") {
          continue;
        }
        const entryWarnings =
          entry.warnings !== undefined && Array.isReadonlyArrayNonEmpty(entry.warnings)
            ? entry.warnings
            : undefined;
        settledTargets.push({
          failureReason: entry.failureReason,
          liveVerification: entry.liveVerification,
          permalink: entry.permalink,
          platform: entry.spec.platform,
          socialAccountId: entry.spec.socialAccountId,
          status: entry.status,
          targetId: entry.spec.targetId,
          ...(entryWarnings !== undefined ? { warnings: entryWarnings } : {}),
        });
      }

      return [
        new TargetOutcomeRecorded({
          failureReason,
          liveVerification: command.liveVerification,
          nextPostStatus,
          permalink: command.permalink,
          platform: target.spec.platform,
          platformPostId: command.platformPostId,
          postId: command.postId,
          round: post.round,
          settledTargets,
          socialAccountId: target.spec.socialAccountId,
          status: command.status,
          targetId: command.targetId,
          ...(warnings !== undefined ? { warnings } : {}),
          workspaceId: command.workspaceId,
        }),
      ];
    }),
    RetryTarget: Effect.fn(function* (state, command) {
      const actor = yield* requireWorkspaceAccess(
        command.workspaceId,
        "workspace:publish",
        "workspace:publish",
      );
      const post = yield* existingPost(state, command.workspaceId);
      const target = post.targets[command.targetId];

      if (target === undefined) {
        return yield* new TargetNotFound();
      }

      const isPostRetryable =
        post.status === "failed" ||
        post.status === "partialFailure" ||
        post.status === "unconfirmed" ||
        post.status === "publishing";

      if (!isPostRetryable || target.status !== "failed") {
        return yield* new TargetNotRetryable({
          currentStatus: target.status,
          targetId: command.targetId,
        });
      }

      const isHumanSession = actor._tag === "Member" && actor.via._tag === "Session";

      if (!isHumanSession && !post.approvedByHuman && targetRequiresHumanApproval(target.spec)) {
        return yield* new HumanSessionRequired({
          action:
            target.spec.platform === "youtube"
              ? "publish a YouTube post without explicit human approval"
              : "publish a TikTok direct post without explicit human approval",
        });
      }

      return [
        new TargetRetried({
          postId: command.postId,
          round: post.round + 1,
          targetId: command.targetId,
          workspaceId: command.workspaceId,
        }),
      ];
    }),
    ReviewPost: Effect.fn(function* (state, command) {
      yield* requireHumanWorkspaceAccess(command.workspaceId, {
        action: "review or approve a post",
        capability: "posts:review",
      });
      const post = yield* existingPost(state, command.workspaceId);

      if (!editableStatuses.has(post.status)) {
        return yield* new PostNotEditable();
      }

      yield* requireReviewedRevision(post, command.revision);

      if (command.decision === "approved" && isApprovedByPerson(post)) {
        return [];
      }

      return [
        new PostReviewed({
          comment: command.comment,
          decision: command.decision,
          postId: command.postId,
          reviewerName: command.reviewerName,
          revision: command.revision,
          workspaceId: command.workspaceId,
        }),
      ];
    }),
    SchedulePost: Effect.fn(function* (state, command) {
      // Requires `workspace:publish`: a `workspace:write`-only AI agent can draft & request review but never publish!
      const actor = yield* requireWorkspaceAccess(
        command.workspaceId,
        "workspace:publish",
        "workspace:publish",
      );
      const post = yield* existingPost(state, command.workspaceId);

      if (
        post.status === "cancelled" ||
        post.status === "published" ||
        post.status === "publishing" ||
        post.status === "unconfirmed"
      ) {
        return yield* new PostCannotSchedule();
      }

      yield* requireReviewedRevision(post, command.revision ?? post.revision);

      // A person scheduling a post approves it only when they say which revision they saw.
      const approvedByHuman =
        post.approvedByHuman ||
        (command.revision !== undefined && actor._tag === "Member" && actor.via._tag === "Session");

      // Google YouTube OAuth compliance and TikTok Content Posting API UX guidelines: any other
      // schedule request (including System workers and API/MCP agents) MUST have prior explicit
      // human approval for YouTube and TikTok Direct Post.
      if (!approvedByHuman && requiresHumanApprovalForTargets(post.targets)) {
        return yield* new HumanSessionRequired({
          action: humanApprovalRequiredAction(post.targets, "schedule"),
        });
      }

      const { scheduledAt, timeZone } = command;

      if (isScheduledAs(post, { approvedByHuman, scheduledAt, timeZone })) {
        return [];
      }

      return [
        new PostScheduled({
          approvedByHuman,
          postId: command.postId,
          scheduledAt,
          timeZone,
          workspaceId: command.workspaceId,
        }),
      ];
    }),
    StartPostPublishing: Effect.fn(function* (state, command) {
      const actor = yield* requireWorkspaceAccess(
        command.workspaceId,
        "workspace:publish",
        "workspace:publish",
      );
      const post = yield* existingPost(state, command.workspaceId);

      if (
        post.status !== "scheduled" &&
        post.status !== "approved" &&
        post.status !== "failed" &&
        post.status !== "partialFailure"
      ) {
        return yield* new PostCannotSchedule();
      }

      // Google YouTube OAuth compliance and TikTok Content Posting API UX guidelines: any
      // non-human-session dispatch (including System scheduled workers and API/MCP agents) MUST
      // have prior explicit human approval for YouTube and TikTok Direct Post.
      const isHumanSession = actor._tag === "Member" && actor.via._tag === "Session";

      if (
        !isHumanSession &&
        !post.approvedByHuman &&
        requiresHumanApprovalForTargets(post.targets)
      ) {
        return yield* new HumanSessionRequired({
          action: humanApprovalRequiredAction(post.targets, "publish"),
        });
      }

      if (actor._tag === "System" && hasChangedSince(post, command.read)) {
        return yield* new PostContentChanged({
          currentRevision: post.revision,
          reason: "This post was edited or scheduled for another time after you read it.",
        });
      }

      return [
        new PostPublishingStarted({
          postId: command.postId,
          round: post.round + 1,
          workspaceId: command.workspaceId,
        }),
      ];
    }),
    SubmitPostForReview: Effect.fn(function* (state, command) {
      yield* requireWorkspaceAccess(command.workspaceId, "workspace:write", "workspace:write");
      const post = yield* existingPost(state, command.workspaceId);

      if (!editableStatuses.has(post.status)) {
        return yield* new PostNotEditable();
      }

      if (post.status === "inReview") {
        return [];
      }

      return [
        new PostSubmittedForReview({ postId: command.postId, workspaceId: command.workspaceId }),
      ];
    }),
    UpdatePost: Effect.fn(function* (state, command) {
      yield* requireWorkspaceAccess(command.workspaceId, "workspace:write", "workspace:write");
      const post = yield* existingPost(state, command.workspaceId);

      if (!editableStatuses.has(post.status)) {
        return yield* new PostNotEditable();
      }

      if (command.parts.length === 0) {
        return yield* new EmptyPostParts();
      }

      if (command.targets.length === 0) {
        return yield* new EmptyPostTargets();
      }

      // Saved twice. A second revision would refuse the approval or schedule of the first one.
      if (isSavedDraft(post, command)) {
        return [];
      }

      return [
        new PostUpdated({
          parts: command.parts,
          postId: command.postId,
          revision: post.revision + 1,
          targets: command.targets,
          ...(command.title !== undefined ? { title: command.title } : {}),
          workspaceId: command.workspaceId,
        }),
      ];
    }),
  },
  evolve: {
    PostCancelled: (state) =>
      state._tag === "Existing"
        ? {
            ...state,
            status: "cancelled" as const,
            targets: cancelPendingTargets(state.targets),
          }
        : state,
    PostCreated: (_, event) => ({
      _tag: "Existing" as const,
      approvedByHuman: false,
      idempotencyKey: event.idempotencyKey,
      parts: event.parts,
      postId: event.postId,
      revision: 0,
      round: 0,
      scheduledAt: null,
      status: "draft" as const,
      targets: buildTargetMap(event.targets),
      timeZone: null,
      ...(event.title !== undefined ? { title: event.title } : {}),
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
            targets: resetFailedTargetsToPending(state.targets),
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
        ? (() => {
            const nextTargets = mergeTargetsOnPostUpdate(state.targets, event.targets);
            const nextBase = allTargetsPublished(nextTargets)
              ? {
                  ...state,
                  scheduledAt: null,
                  status: "published" as const,
                  timeZone: null,
                }
              : resetStatusOnPostUpdate(state);

            return {
              ...nextBase,
              approvedByHuman: false,
              parts: event.parts,
              revision: event.revision ?? state.revision,
              targets: nextTargets,
              ...(event.title !== undefined ? { title: event.title } : {}),
            };
          })()
        : state,
    TargetLiveVerified: (state, event) =>
      state._tag === "Existing"
        ? {
            ...state,
            targets: setTargetLiveVerification(
              state.targets,
              event.targetId,
              event.liveVerification,
            ),
          }
        : state,
    TargetOutcomeRecorded: (state, event) =>
      state._tag === "Existing"
        ? {
            ...state,
            status: event.nextPostStatus,
            targets: setTargetOutcome(state.targets, event),
          }
        : state,
    TargetRetried: (state, event) =>
      state._tag === "Existing"
        ? {
            ...state,
            round: event.round,
            status: "publishing" as const,
            targets: resetTargetToPending(state.targets, event.targetId),
          }
        : state,
  },
  id: PostId,
  initial: { _tag: "Absent" },
  invariants: {
    ExistingPostPreservesDraftParts: (state) =>
      state._tag !== "Existing" || state.parts.length >= 1,
  },
  keyOf: (command) => command.postId,
  reply: {
    CreatePost: (state) => ({
      postId: state._tag === "Existing" ? state.postId : PostId.make("absent"),
    }),
    UpdatePost: (state) => ({ revision: state._tag === "Existing" ? state.revision : 0 }),
  },
  state: PostState,
  transitions: {
    CancelledPostStaysCancelled: ({ after, before }) =>
      !(before._tag === "Existing" && before.status === "cancelled") ||
      (after._tag === "Existing" && after.status === "cancelled"),
    PublishedPostStaysPublished: ({ after, before }) =>
      !(before._tag === "Existing" && before.status === "published") ||
      (after._tag === "Existing" && after.status === "published"),
  },
}) {}
