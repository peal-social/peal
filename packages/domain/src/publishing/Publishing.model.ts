import * as Domain from "@alchemy.run/domain";
import { WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { requireWorkspaceAccess } from "../shared/Authorization.ts";
import { retryPolicyDelivery } from "../shared/PolicyRetry.ts";
import { Forbidden } from "../shared/Rejections.ts";
import { Session } from "../shared/Session.middleware.ts";
import { MediaAsset } from "./MediaAsset.aggregate.ts";
import { Post, resetStatusOnPostUpdate } from "./Post.aggregate.ts";
import {
  PostCancelled,
  PostPart,
  PostScheduled,
  PostStatus,
  PostTargetSpec,
  PostUpdated,
  TargetOutcomeRecorded,
  TargetOutcomeStatus,
} from "./Post.command.ts";
import { PublishDispatcher } from "./PublishDispatcher.external.ts";
import { Queue, WebhookEndpoint } from "./QueueAndWebhooks.aggregate.ts";

export { PublishDispatcher, PublishDispatchFailed } from "./PublishDispatcher.external.ts";

export class PublishNotifications extends Domain.Policy("PublishNotifications", {
  from: Post,
  on: [PostScheduled, PostUpdated, PostCancelled, TargetOutcomeRecorded],
}) {}

export const PublishNotificationsLive = PublishNotifications.toLayer(
  Effect.gen(function* () {
    const dispatcher = yield* PublishDispatcher;

    return Effect.fn(function* ({ event }) {
      yield* Match.value(event).pipe(
        Match.tagsExhaustive({
          PostCancelled: (cancelled) =>
            retryPolicyDelivery(
              "PublishNotifications.cancelScheduledPublish",
              { postId: cancelled.postId, workspaceId: cancelled.workspaceId },
              dispatcher.cancelScheduledPublish({
                postId: cancelled.postId,
                workspaceId: cancelled.workspaceId,
              }),
            ),
          PostScheduled: Effect.fn(function* (scheduled) {
            const enqueueEffect = retryPolicyDelivery(
              "PublishNotifications.enqueueScheduledPublish",
              { postId: scheduled.postId, workspaceId: scheduled.workspaceId },
              dispatcher.enqueueScheduledPublish({
                postId: scheduled.postId,
                scheduledAt: scheduled.scheduledAt,
                workspaceId: scheduled.workspaceId,
              }),
            );
            // Single attempt: webhook emission fans out audit + per-endpoint jobs, so retrying
            // here on partial failure can duplicate already-enqueued webhook deliveries.
            const webhookEffect = dispatcher
              .emitWebhook({
                eventType: "post.scheduled",
                postId: scheduled.postId,
                workspaceId: scheduled.workspaceId,
              })
              .pipe(
                Effect.asVoid,
                Effect.catchTag("PublishDispatchFailed", (error) =>
                  Effect.logWarning("PublishNotifications.emitWebhook failed").pipe(
                    Effect.annotateLogs({
                      errorTag: error._tag,
                      eventType: "post.scheduled",
                      postId: scheduled.postId,
                      reason: error.reason,
                      workspaceId: scheduled.workspaceId,
                    }),
                  ),
                ),
              );

            yield* Effect.all([enqueueEffect, webhookEffect], { concurrency: 2, discard: true });
          }),
          PostUpdated: (updated) =>
            retryPolicyDelivery(
              "PublishNotifications.cancelScheduledPublish",
              { postId: updated.postId, workspaceId: updated.workspaceId },
              dispatcher.cancelScheduledPublish({
                postId: updated.postId,
                workspaceId: updated.workspaceId,
              }),
            ),
          TargetOutcomeRecorded: Effect.fn(function* (outcome) {
            // Post-level lifecycle webhooks fire once the post settles out of "publishing".
            let webhookEventType: "post.published" | "post.failed" | "post.unconfirmed" | null =
              null;

            if (outcome.nextPostStatus === "published") {
              webhookEventType = "post.published";
            } else if (
              outcome.nextPostStatus === "failed" ||
              outcome.nextPostStatus === "partialFailure"
            ) {
              webhookEventType = "post.failed";
            } else if (outcome.nextPostStatus === "unconfirmed") {
              webhookEventType = "post.unconfirmed";
            }

            const webhookEffect =
              webhookEventType !== null
                ? dispatcher
                    .emitWebhook({
                      eventType: webhookEventType,
                      postId: outcome.postId,
                      workspaceId: outcome.workspaceId,
                    })
                    .pipe(
                      Effect.asVoid,
                      Effect.catchTag("PublishDispatchFailed", (error) =>
                        Effect.logWarning("PublishNotifications.emitWebhook failed").pipe(
                          Effect.annotateLogs({
                            errorTag: error._tag,
                            eventType: webhookEventType,
                            postId: outcome.postId,
                            reason: error.reason,
                            workspaceId: outcome.workspaceId,
                          }),
                        ),
                      ),
                    )
                : Effect.void;

            // Live visibility verification is scheduled per published target (TikTok/YouTube).
            const verifyEffect =
              outcome.status === "published" && outcome.liveVerification === "pending"
                ? retryPolicyDelivery(
                    "PublishNotifications.enqueueLiveVerification",
                    {
                      postId: outcome.postId,
                      targetId: outcome.targetId,
                      workspaceId: outcome.workspaceId,
                    },
                    dispatcher.enqueueLiveVerification({
                      ...(outcome.platformPostId !== null
                        ? { externalPostId: outcome.platformPostId }
                        : {}),
                      ...(outcome.platform !== undefined ? { platform: outcome.platform } : {}),
                      postId: outcome.postId,
                      ...(outcome.socialAccountId !== undefined
                        ? { socialAccountId: outcome.socialAccountId }
                        : {}),
                      targetId: outcome.targetId,
                      workspaceId: outcome.workspaceId,
                    }),
                  )
                : Effect.void;

            yield* Effect.all([webhookEffect, verifyEffect], { concurrency: 2, discard: true });
          }),
        }),
      );
    });
  }),
);

const buildInitialTargetStatuses = (
  targets: readonly PostTargetSpec[],
): Readonly<Record<string, TargetOutcomeStatus>> =>
  Object.fromEntries(targets.map((target) => [target.targetId, "pending" as const]));

const resetFailedTargetStatuses = (
  targetStatuses: Readonly<Record<string, TargetOutcomeStatus>> | undefined,
): Readonly<Record<string, TargetOutcomeStatus>> | undefined =>
  targetStatuses === undefined
    ? undefined
    : Record.map(targetStatuses, (status) => (status === "failed" ? ("pending" as const) : status));

const cancelPendingTargetStatuses = (
  targetStatuses: Readonly<Record<string, TargetOutcomeStatus>> | undefined,
): Readonly<Record<string, TargetOutcomeStatus>> | undefined =>
  targetStatuses === undefined
    ? undefined
    : Record.map(targetStatuses, (status) =>
        status === "pending" ? ("cancelled" as const) : status,
      );

const PostSummary = Schema.Struct({
  partCount: Schema.Int,
  parts: Schema.optionalKey(Schema.Array(PostPart)),
  previewText: Schema.String,
  scheduledAt: Schema.NullOr(Schema.DateTimeUtc),
  status: PostStatus,
  targetCount: Schema.Int,
  targets: Schema.optionalKey(Schema.Array(PostTargetSpec)),
  targetStatuses: Schema.optionalKey(Schema.Record(Schema.String, TargetOutcomeStatus)),
  timeZone: Schema.optionalKey(Schema.NullOr(TimeZone)),
});

export class WorkspacePosts extends Domain.View("WorkspacePosts", {
  evolve: {
    PostCancelled: (view, event) => {
      const existing = view.posts[event.postId];
      if (existing === undefined) {
        return view;
      }

      const targetStatuses = cancelPendingTargetStatuses(existing.targetStatuses);

      return {
        ...view,
        posts: {
          ...view.posts,
          [event.postId]: {
            ...existing,
            status: "cancelled" as const,
            ...(targetStatuses !== undefined ? { targetStatuses } : {}),
          },
        },
      };
    },
    PostCreated: (view, event) => ({
      ...view,
      posts: {
        ...view.posts,
        [event.postId]: {
          partCount: event.parts.length,
          parts: event.parts,
          previewText: (event.parts[0]?.text ?? "").slice(0, 140),
          scheduledAt: null,
          status: "draft" as const,
          targetCount: event.targets.length,
          targets: event.targets,
          targetStatuses: buildInitialTargetStatuses(event.targets),
          timeZone: null,
        },
      },
    }),
    PostPublishingStarted: (view, event) => {
      const existing = view.posts[event.postId];
      if (existing === undefined) {
        return view;
      }

      const targetStatuses = resetFailedTargetStatuses(existing.targetStatuses);

      return {
        ...view,
        posts: {
          ...view.posts,
          [event.postId]: {
            ...existing,
            status: "publishing" as const,
            ...(targetStatuses !== undefined ? { targetStatuses } : {}),
          },
        },
      };
    },
    PostReviewed: (view, event) => {
      const existing = view.posts[event.postId];

      return existing === undefined
        ? view
        : {
            ...view,
            posts: {
              ...view.posts,
              [event.postId]: {
                ...existing,
                status: event.decision === "approved" ? ("approved" as const) : ("draft" as const),
              },
            },
          };
    },
    PostScheduled: (view, event) => {
      const existing = view.posts[event.postId];

      return existing === undefined
        ? view
        : {
            ...view,
            posts: {
              ...view.posts,
              [event.postId]: {
                ...existing,
                scheduledAt: event.scheduledAt,
                status: "scheduled" as const,
                timeZone: event.timeZone,
              },
            },
          };
    },
    PostSubmittedForReview: (view, event) => {
      const existing = view.posts[event.postId];

      return existing === undefined
        ? view
        : {
            ...view,
            posts: { ...view.posts, [event.postId]: { ...existing, status: "inReview" as const } },
          };
    },
    PostUpdated: (view, event) => {
      const existing = view.posts[event.postId];

      return existing === undefined
        ? view
        : {
            ...view,
            posts: {
              ...view.posts,
              [event.postId]: {
                ...resetStatusOnPostUpdate(existing),
                partCount: event.parts.length,
                parts: event.parts,
                previewText: (event.parts[0]?.text ?? "").slice(0, 140),
                targetCount: event.targets.length,
                targets: event.targets,
                targetStatuses: buildInitialTargetStatuses(event.targets),
              },
            },
          };
    },
    TargetOutcomeRecorded: (view, event) => {
      const existing = view.posts[event.postId];

      return existing === undefined
        ? view
        : {
            ...view,
            posts: {
              ...view.posts,
              [event.postId]: {
                ...existing,
                status: event.nextPostStatus,
                targetStatuses: {
                  ...existing.targetStatuses,
                  [event.targetId]: event.status,
                },
              },
            },
          };
    },
  },
  from: [Post],
  initial: { posts: {} },
  key: WorkspaceId,
  keyOf: {
    PostCancelled: ({ event }) => event.workspaceId,
    PostCreated: ({ event }) => event.workspaceId,
    PostPublishingStarted: ({ event }) => event.workspaceId,
    PostReviewed: ({ event }) => event.workspaceId,
    PostScheduled: ({ event }) => event.workspaceId,
    PostSubmittedForReview: ({ event }) => event.workspaceId,
    PostUpdated: ({ event }) => event.workspaceId,
    TargetOutcomeRecorded: ({ event }) => event.workspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden],
  state: Schema.Struct({ posts: Schema.Record(Schema.String, PostSummary) }),
  version: 1,
}) {}

export const WorkspacePostsLive = WorkspacePosts.toLayer(
  Effect.succeed(
    Effect.fn(function* (request) {
      yield* requireWorkspaceAccess(request.key, "workspace:read", "workspace:read");
    }),
  ),
);

/** Media uploads, multi-part posts, weekly queue slots, live visibility checks, and Standard Webhooks. */
export class Publishing extends Domain.Model("Publishing", {
  aggregates: [MediaAsset, Post, Queue, WebhookEndpoint],
  policies: [PublishNotifications],
  views: [WorkspacePosts],
}) {}

export const PublishingHandlers = Layer.mergeAll(WorkspacePostsLive, PublishNotificationsLive);
