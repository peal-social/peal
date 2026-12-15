import * as Domain from "@alchemy.run/domain";
import { WorkspaceId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Schema from "effect/Schema";
import { requireWorkspaceAccess } from "../shared/Authorization.ts";
import { Forbidden } from "../shared/Rejections.ts";
import { Session } from "../shared/Session.middleware.ts";
import { MediaAsset } from "./MediaAsset.aggregate.ts";
import { Post } from "./Post.aggregate.ts";
import {
  PostPublishingStarted,
  PostScheduled,
  PostStatus,
  TargetOutcomeRecorded,
} from "./Post.command.ts";
import { PublishDispatcher } from "./PublishDispatcher.external.ts";
import { Queue, WebhookEndpoint } from "./QueueAndWebhooks.aggregate.ts";

export { PublishDispatcher, PublishDispatchFailed } from "./PublishDispatcher.external.ts";

export class PublishNotifications extends Domain.Policy("PublishNotifications", {
  from: Post,
  on: [PostScheduled, PostPublishingStarted, TargetOutcomeRecorded],
}) {}

export const PublishNotificationsLive = PublishNotifications.toLayer(
  Effect.gen(function* () {
    const dispatcher = yield* PublishDispatcher;

    return Effect.fn(function* ({ event }) {
      yield* Match.value(event).pipe(
        Match.tagsExhaustive({
          PostPublishingStarted: () => Effect.void,
          PostScheduled: (scheduled) =>
            dispatcher
              .emitWebhook({
                eventType: "post.scheduled",
                postId: scheduled.postId,
                workspaceId: scheduled.workspaceId,
              })
              .pipe(Effect.catchTag("PublishDispatchFailed", () => Effect.void)),
          TargetOutcomeRecorded: Effect.fn(function* (outcome) {
            if (outcome.status === "published") {
              yield* dispatcher
                .emitWebhook({
                  eventType: "post.published",
                  postId: outcome.postId,
                  workspaceId: outcome.workspaceId,
                })
                .pipe(Effect.catchTag("PublishDispatchFailed", () => Effect.void));

              if (outcome.liveVerification === "pending") {
                yield* dispatcher
                  .enqueueLiveVerification({
                    postId: outcome.postId,
                    targetId: outcome.targetId,
                    workspaceId: outcome.workspaceId,
                  })
                  .pipe(Effect.catchTag("PublishDispatchFailed", () => Effect.void));
              }
            } else if (outcome.status === "failed" || outcome.status === "unconfirmed") {
              yield* dispatcher
                .emitWebhook({
                  eventType: outcome.status === "failed" ? "post.failed" : "post.unconfirmed",
                  postId: outcome.postId,
                  workspaceId: outcome.workspaceId,
                })
                .pipe(Effect.catchTag("PublishDispatchFailed", () => Effect.void));
            }
          }),
        }),
      );
    });
  }),
);

const PostSummary = Schema.Struct({
  partCount: Schema.Int,
  previewText: Schema.String,
  scheduledAt: Schema.NullOr(Schema.DateTimeUtc),
  status: PostStatus,
  targetCount: Schema.Int,
});

export class WorkspacePosts extends Domain.View("WorkspacePosts", {
  evolve: {
    PostCancelled: (view, event) => {
      const existing = view.posts[event.postId];

      return existing === undefined
        ? view
        : {
            ...view,
            posts: { ...view.posts, [event.postId]: { ...existing, status: "cancelled" as const } },
          };
    },
    PostCreated: (view, event) => ({
      ...view,
      posts: {
        ...view.posts,
        [event.postId]: {
          partCount: event.parts.length,
          previewText: (event.parts[0]?.text ?? "").slice(0, 140),
          scheduledAt: null,
          status: "draft" as const,
          targetCount: event.targets.length,
        },
      },
    }),
    PostPublishingStarted: (view, event) => {
      const existing = view.posts[event.postId];

      return existing === undefined
        ? view
        : {
            ...view,
            posts: {
              ...view.posts,
              [event.postId]: { ...existing, status: "publishing" as const },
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
                ...existing,
                partCount: event.parts.length,
                previewText: (event.parts[0]?.text ?? "").slice(0, 140),
                targetCount: event.targets.length,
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
              [event.postId]: { ...existing, status: event.nextPostStatus },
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
