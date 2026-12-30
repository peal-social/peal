import * as Domain from "@alchemy.run/domain";
import type { PostId } from "@peal/shared/Ids";
import { WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import {
  maxTargetFailureReasonLength,
  maxTargetWarningLength,
  maxTargetWarnings,
} from "@peal/shared/WebhookEvents";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Schema from "effect/Schema";
import { requireWorkspaceAccess } from "../shared/Authorization.ts";
import { retryPolicyDeliveryOrDie } from "../shared/PolicyRetry.ts";
import { Forbidden } from "../shared/Rejections.ts";
import { Session } from "../shared/Session.middleware.ts";
import { MediaAsset } from "./MediaAsset.aggregate.ts";
import { MediaWebhooks, MediaWebhooksLive } from "./MediaWebhooks.policy.ts";
import {
  Post,
  matchPublishedTargetsOnPostUpdate,
  resetStatusOnPostUpdate,
} from "./Post.aggregate.ts";
import {
  PostCancelled,
  PostPart,
  PostScheduled,
  PostStatus,
  PostTargetSpec,
  PostTitle,
  PostUpdated,
  StoredPostRevision,
  TargetOutcomeRecorded,
  TargetOutcomeStatus,
  TargetRetried,
} from "./Post.command.ts";
import { PublishDispatcher } from "./PublishDispatcher.external.ts";
import {
  Queue,
  ScrubWebhookEndpointSecret,
  WebhookEndpoint,
} from "./QueueAndWebhooks.aggregate.ts";
import { fitWorkspacePosts } from "./WorkspacePostsLimit.ts";
import { WorkspaceQueueSlots, WorkspaceQueueSlotsLive } from "./WorkspaceQueueSlots.view.ts";
import { WorkspaceWebhooks, WorkspaceWebhooksLive } from "./WorkspaceWebhooks.view.ts";

export { PublishDispatcher, PublishDispatchFailed } from "./PublishDispatcher.external.ts";

export class PublishNotifications extends Domain.Policy("PublishNotifications", {
  from: Post,
  on: [PostScheduled, PostUpdated, PostCancelled, TargetRetried, TargetOutcomeRecorded],
}) {}

export const PublishNotificationsLive = PublishNotifications.toLayer(
  Effect.gen(function* () {
    const dispatcher = yield* PublishDispatcher;

    return Effect.fn(function* ({ envelope, event }) {
      const eventIdentity = `seq_${String(envelope.seq)}`;
      // The event's identity names the jobs, so delivering it again adds none.
      const emitWebhook = (
        eventType: "post.failed" | "post.published" | "post.scheduled" | "post.unconfirmed",
        { postId, workspaceId }: { readonly postId: PostId; readonly workspaceId: WorkspaceId },
      ) =>
        retryPolicyDeliveryOrDie(
          "PublishNotifications.emitWebhook",
          { eventType, postId, workspaceId },
          dispatcher.emitWebhook({ eventIdentity, eventType, postId, workspaceId }),
        );

      yield* Match.value(event).pipe(
        Match.tagsExhaustive({
          PostCancelled: (cancelled) =>
            retryPolicyDeliveryOrDie(
              "PublishNotifications.cancelScheduledPublish",
              { postId: cancelled.postId, workspaceId: cancelled.workspaceId },
              dispatcher.cancelScheduledPublish({
                postId: cancelled.postId,
                workspaceId: cancelled.workspaceId,
              }),
            ),
          PostScheduled: Effect.fn(function* (scheduled) {
            const enqueueEffect = retryPolicyDeliveryOrDie(
              "PublishNotifications.enqueueScheduledPublish",
              { postId: scheduled.postId, workspaceId: scheduled.workspaceId },
              dispatcher.enqueueScheduledPublish({
                eventIdentity,
                postId: scheduled.postId,
                scheduledAt: scheduled.scheduledAt,
                workspaceId: scheduled.workspaceId,
              }),
            );
            const webhookEffect = emitWebhook("post.scheduled", scheduled);

            yield* Effect.all([enqueueEffect, webhookEffect], { concurrency: 2, discard: true });
          }),
          PostUpdated: (updated) =>
            retryPolicyDeliveryOrDie(
              "PublishNotifications.cancelScheduledPublish",
              { postId: updated.postId, workspaceId: updated.workspaceId },
              dispatcher.cancelScheduledPublish({
                postId: updated.postId,
                workspaceId: updated.workspaceId,
              }),
            ),
          TargetRetried: (retried) =>
            retryPolicyDeliveryOrDie(
              "PublishNotifications.enqueueScheduledPublish",
              {
                postId: retried.postId,
                targetId: retried.targetId,
                workspaceId: retried.workspaceId,
              },
              dispatcher.enqueueScheduledPublish({
                eventIdentity,
                postId: retried.postId,
                retryTargetIds: [retried.targetId],
                round: retried.round,
                scheduledAt: envelope.at,
                workspaceId: retried.workspaceId,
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
              webhookEventType !== null ? emitWebhook(webhookEventType, outcome) : Effect.void;

            const settledWebhookEffect =
              webhookEventType !== null
                ? Effect.gen(function* () {
                    if (outcome.round === undefined || outcome.settledTargets === undefined) {
                      yield* Effect.logWarning(
                        "PublishNotifications skipped post.finished webhook: missing round or settledTargets on legacy TargetOutcomeRecorded",
                      ).pipe(
                        Effect.annotateLogs({
                          postId: outcome.postId,
                          workspaceId: outcome.workspaceId,
                        }),
                      );
                      return;
                    }

                    yield* retryPolicyDeliveryOrDie(
                      "PublishNotifications.emitWorkspaceEvent",
                      {
                        eventType: "post.finished",
                        postId: outcome.postId,
                        workspaceId: outcome.workspaceId,
                      },
                      dispatcher.emitWorkspaceEvent({
                        event: {
                          data: {
                            finishedAt: envelope.at,
                            outcome: outcome.nextPostStatus,
                            postId: outcome.postId,
                            round: outcome.round,
                            targets: outcome.settledTargets,
                          },
                          type: "post.finished",
                        },
                        eventIdentity,
                        occurredAt: envelope.at,
                        subjectId: outcome.postId,
                        workspaceId: outcome.workspaceId,
                      }),
                    );

                    if (outcome.nextPostStatus === "partialFailure") {
                      let failedCount = 0;
                      let publishedCount = 0;
                      for (const target of outcome.settledTargets) {
                        if (target.status === "failed") {
                          failedCount += 1;
                        } else if (target.status === "published") {
                          publishedCount += 1;
                        }
                      }

                      yield* retryPolicyDeliveryOrDie(
                        "PublishNotifications.emitWorkspaceEvent",
                        {
                          eventType: "post.partial",
                          postId: outcome.postId,
                          workspaceId: outcome.workspaceId,
                        },
                        dispatcher.emitWorkspaceEvent({
                          event: {
                            data: {
                              failedCount,
                              finishedAt: envelope.at,
                              postId: outcome.postId,
                              publishedCount,
                              round: outcome.round,
                              targets: outcome.settledTargets,
                            },
                            type: "post.partial",
                          },
                          eventIdentity,
                          occurredAt: envelope.at,
                          subjectId: outcome.postId,
                          workspaceId: outcome.workspaceId,
                        }),
                      );
                    }
                  })
                : Effect.void;

            // Live visibility verification is scheduled per published target (TikTok/YouTube).
            const verifyEffect =
              outcome.status === "published" && outcome.liveVerification === "pending"
                ? retryPolicyDeliveryOrDie(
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

            yield* Effect.all([webhookEffect, settledWebhookEffect, verifyEffect], {
              concurrency: 3,
              discard: true,
            });
          }),
        }),
      );
    });
  }),
);

export const PostSummaryTarget = Schema.Struct({
  ...PostTargetSpec.fields,
  failureReason: Schema.optionalKey(Schema.NullOr(Schema.String)),
  permalink: Schema.optionalKey(
    Schema.String.annotate({ description: "Address of the live post on the network." }),
  ),
  platformPostId: Schema.optionalKey(Schema.NullOr(Schema.String)),
  status: Schema.optionalKey(TargetOutcomeStatus),
  warnings: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type PostSummaryTarget = typeof PostSummaryTarget.Type;

export const PostSummary = Schema.Struct({
  partCount: Schema.Int,
  parts: Schema.optionalKey(Schema.Array(PostPart)),
  previewText: Schema.String,
  publishedAt: Schema.optionalKey(Schema.NullOr(Schema.DateTimeUtc)),
  revision: StoredPostRevision,
  scheduledAt: Schema.NullOr(Schema.DateTimeUtc),
  status: PostStatus,
  targetCount: Schema.Int,
  targets: Schema.optionalKey(Schema.Array(PostSummaryTarget)),
  timeZone: Schema.optionalKey(Schema.NullOr(TimeZone)),
  title: Schema.optionalKey(PostTitle),
});

type PostSummary = typeof PostSummary.Type;

/** Lists a new or edited post, and makes room for it when the list is full. */
const withListedPost = (
  view: { readonly posts: Readonly<Record<string, PostSummary>> },
  postId: string,
  post: PostSummary,
) => ({
  ...view,
  posts: fitWorkspacePosts({
    changedPostId: postId,
    isNew: view.posts[postId] === undefined,
    posts: { ...view.posts, [postId]: post },
    shorten: ({ parts: _parts, targets, ...summary }) => ({
      ...summary,
      ...(targets !== undefined
        ? {
            targets: targets.map(
              ({ platform, platformPostId, socialAccountId, status, targetId }) => ({
                platform,
                ...(platformPostId !== undefined ? { platformPostId } : {}),
                socialAccountId,
                ...(status !== undefined ? { status } : {}),
                targetId,
              }),
            ),
          }
        : {}),
    }),
    // Without targets, a post cannot be approved or sent by mistake.
    withoutContent: ({ parts: _parts, targets: _targets, ...summary }) => summary,
  }),
});

const updatePostSummaryStatusAndTargets = (
  view: { readonly posts: Readonly<Record<string, PostSummary>> },
  postId: string,
  nextStatus: PostStatus,
  mapTarget: (target: PostSummaryTarget) => PostSummaryTarget,
) => {
  const existing = view.posts[postId];
  if (existing === undefined) {
    return view;
  }

  const targets = existing.targets?.map(mapTarget);

  return {
    ...view,
    posts: {
      ...view.posts,
      [postId]: {
        ...existing,
        status: nextStatus,
        ...(targets !== undefined ? { targets } : {}),
      },
    },
  };
};

export class WorkspacePosts extends Domain.View("WorkspacePosts", {
  events: [],
  evolve: {
    PostCancelled: (view, event) =>
      updatePostSummaryStatusAndTargets(view, event.postId, "cancelled", (target) =>
        target.status === undefined || target.status === "pending"
          ? { ...target, status: "cancelled" as const }
          : target,
      ),
    PostCreated: (view, event) =>
      withListedPost(view, event.postId, {
        partCount: event.parts.length,
        parts: event.parts,
        previewText: (event.parts[0]?.text ?? "").slice(0, 140),
        revision: 0,
        scheduledAt: null,
        status: "draft" as const,
        targetCount: event.targets.length,
        targets: event.targets.map((target) => ({ ...target, status: "pending" as const })),
        timeZone: null,
        ...(event.title !== undefined ? { title: event.title.trim() } : {}),
      }),
    PostPublishingStarted: (view, event) =>
      updatePostSummaryStatusAndTargets(view, event.postId, "publishing", (target) => {
        if (target.status !== "failed") {
          return target;
        }
        const { warnings: _warnings, ...rest } = target;

        return { ...rest, failureReason: null, status: "pending" as const };
      }),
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
      if (existing === undefined) {
        return view;
      }

      const nextTargets: PostSummaryTarget[] = matchPublishedTargetsOnPostUpdate(
        existing.targets ?? [],
        event.targets,
        (target) => ({
          platform: target.platform,
          socialAccountId: target.socialAccountId,
          status: target.status,
          targetId: target.targetId,
        }),
      ).map(([target, matched]) =>
        matched !== undefined
          ? { ...matched, targetId: target.targetId }
          : { ...target, status: "pending" as const },
      );
      const allPublished =
        Array.isReadonlyArrayNonEmpty(nextTargets) &&
        nextTargets.every((target) => target.status === "published");
      const nextBase = allPublished
        ? {
            ...existing,
            scheduledAt: null,
            status: "published" as const,
            timeZone: null,
          }
        : resetStatusOnPostUpdate(existing);

      return withListedPost(view, event.postId, {
        ...nextBase,
        partCount: event.parts.length,
        parts: event.parts,
        previewText: (event.parts[0]?.text ?? "").slice(0, 140),
        ...(event.revision !== undefined ? { revision: event.revision } : {}),
        targetCount: nextTargets.length,
        targets: nextTargets,
        ...(event.title !== undefined ? { title: event.title.trim() } : {}),
      });
    },
    TargetOutcomeRecorded: (view, event, context) => {
      const existing = view.posts[event.postId];
      if (existing === undefined) {
        return view;
      }

      const isPublished =
        event.nextPostStatus === "published" || event.nextPostStatus === "partialFailure";
      const publishedAt = isPublished ? (existing.publishedAt ?? context.at) : existing.publishedAt;
      const nextFailureReason =
        event.failureReason !== null
          ? event.failureReason.slice(0, maxTargetFailureReasonLength)
          : null;
      const nextWarnings =
        event.warnings !== undefined && Array.isReadonlyArrayNonEmpty(event.warnings)
          ? event.warnings
              .slice(0, maxTargetWarnings)
              .map((warning) => warning.slice(0, maxTargetWarningLength))
          : undefined;
      const targets = existing.targets?.map((target) => {
        if (target.targetId !== event.targetId) {
          return target;
        }
        const { warnings: _previousWarnings, ...rest } = target;

        return {
          ...rest,
          failureReason: nextFailureReason,
          ...(event.permalink !== null ? { permalink: event.permalink } : {}),
          platformPostId: event.platformPostId,
          status: event.status,
          ...(nextWarnings !== undefined ? { warnings: nextWarnings } : {}),
        };
      });

      return {
        ...view,
        posts: {
          ...view.posts,
          [event.postId]: {
            ...existing,
            ...(publishedAt !== undefined ? { publishedAt } : {}),
            status: event.nextPostStatus,
            ...(targets !== undefined ? { targets } : {}),
          },
        },
      };
    },
    TargetRetried: (view, event) =>
      updatePostSummaryStatusAndTargets(view, event.postId, "publishing", (target) => {
        if (target.targetId !== event.targetId) {
          return target;
        }
        const { warnings: _warnings, ...rest } = target;

        return { ...rest, failureReason: null, status: "pending" as const };
      }),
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
    TargetRetried: ({ event }) => event.workspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden],
  state: Schema.Struct({ posts: Schema.Record(Schema.String, PostSummary) }),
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
  policies: [PublishNotifications, MediaWebhooks],
  rewrites: [ScrubWebhookEndpointSecret],
  views: [WorkspacePosts, WorkspaceQueueSlots, WorkspaceWebhooks],
}) {}

export const PublishingHandlers = Layer.mergeAll(
  WorkspacePostsLive,
  WorkspaceQueueSlotsLive,
  WorkspaceWebhooksLive,
  PublishNotificationsLive,
  MediaWebhooksLive,
);
