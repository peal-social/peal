import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Schema from "effect/Schema";
import {
  ApprovalChanged,
  CallInFlight,
  ContentRejected,
  DuplicatePost,
  DuplicateSocialAccount,
  EmptyPart,
  IdempotencyKeyReused,
  InvalidCursor,
  InvalidTransition,
  LastTargetLeft,
  NotChangeable,
  PlanLimitReached,
  PostNotFound,
  QueueHasNoRoom,
  QueueNotFound,
  ScheduleInPast,
  SlotNeedsTime,
  SlotTaken,
  TagNotFound,
  TargetNotFound,
  TooManyTags,
  UnknownMedia,
  UnknownSocialAccounts,
} from "peal-contract/Errors";
import type {
  ContentSchema,
  NewTargetSchema,
  PostSchema,
  ScheduleSchema,
} from "peal-contract/PostsGroup";
import { PublicApi } from "peal-contract/PublicApi";
import { Approvals } from "peal-domain-publishing/Approval/ChooseApprovals.command";
import { RequestId } from "peal-domain-publishing/Approval/Request.id";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { Content } from "peal-domain-publishing/Post/Content";
import { type PostState } from "peal-domain-publishing/Post/PostState";
import { Destination, isRetryable, type Target } from "peal-domain-publishing/Post/Target";
import { QueueId } from "peal-domain-publishing/Queue/Slot.id";
import { When } from "peal-domain-publishing/Schedule/Schedule";
import { TagId } from "peal-domain-publishing/Tag/Tag.id";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { PostAnswers } from "./Answering.ts";
import { answer, atSurface, decodeWith, idempotency, workspaceOf } from "./Domain.ts";

type PublicContent = typeof ContentSchema.Type;
type PublicSchedule = typeof ScheduleSchema.Type;
type PublicTarget = typeof NewTargetSchema.Type;
type PublicPost = typeof PostSchema.Type;

/** The rejections every scheduling command answers, as the contract writes them. */
const scheduling = {
  ScheduleInPast,
  SlotTaken,
  SlotNeedsTime,
  QueueNotFound,
  QueueHasNoRoom,
  PlanLimitReached,
  EmptyPart,
  UnknownSocialAccounts,
  UnknownMedia: (rejection: { readonly assetIds: ReadonlyArray<string> }) =>
    UnknownMedia.make({ mediaIds: [...rejection.assetIds] }),
  ContentRejected: (rejection: { readonly violations: ReadonlyArray<object> }) =>
    ContentRejected.make({
      violations: rejection.violations.map((violation) => ({ ...violation })),
    }),
} as const;

/** What a request says a post says, in the model's own shape. */
export const contentOf = (content: PublicContent) =>
  decodeWith(Content, ["body", "content"])({
    parts: content.parts.map((part) => ({
      text: part.text,
      media: part.media ?? [],
      delaySeconds: part.delaySeconds ?? 0,
      ...(part.overrides === undefined ? {} : { overrides: part.overrides }),
      ...(part.altTexts === undefined
        ? {}
        : { altTexts: part.altTexts.map(({ mediaId, text }) => ({ assetId: mediaId, text })) }),
    })),
    ...(content.poll === undefined ? {} : { poll: content.poll }),
  });

/** The post's targets, one per social account, each with an id drawn from the request's key or fresh. */
export const destinationsOf = (
  targets: ReadonlyArray<PublicTarget>,
  idOf: (kind: string) => string,
) =>
  decodeWith(Schema.Array(Destination), ["body", "targets"])(
    targets.map((target, index) => ({
      targetId: idOf(`target-${index}`),
      socialAccountId: target.socialAccountId,
      ...(target.options === undefined ? {} : { options: target.options }),
    })),
  );

/** When a request asks a post to go out, in the model's shape, with the queue whose time it takes. */
export const whenOf = (schedule: PublicSchedule) =>
  Effect.gen(function* () {
    const decode = decodeWith(When, ["body", "schedule"]);
    switch (schedule.type) {
      case "now":
        return {
          when: yield* decode({ _tag: "Now", timeZone: schedule.timeZone ?? "UTC" }),
          queueId: null,
        };
      case "at":
        return {
          when: yield* decode({
            _tag: "Instant",
            at: schedule.at,
            timeZone: schedule.timeZone ?? "UTC",
          }),
          queueId: schedule.queueId === undefined ? null : QueueId.make(schedule.queueId),
        };
      case "wallClock": {
        const [year, month, day] = schedule.date.split("-").map(Number);
        const [hour, minute] = schedule.time.split(":").map(Number);
        return {
          when: yield* decode({
            _tag: "WallClock",
            date: { year, month, day },
            time: { hour, minute },
            timeZone: schedule.timeZone,
          }),
          queueId: schedule.queueId === undefined ? null : QueueId.make(schedule.queueId),
        };
      }
      case "nextSlot":
        return {
          when: yield* decode({ _tag: "NextSlot" }),
          queueId: QueueId.make(schedule.queueId),
        };
    }
  });

export const listedStatus = {
  Draft: "draft",
  PendingApproval: "pendingApproval",
  Scheduled: "scheduled",
  Publishing: "publishing",
  Finished: "finished",
  Cancelled: "cancelled",
} as const;

const targetOf = (target: Target): PublicPost["targets"][number] => {
  const { status } = target;
  const published = status._tag === "Published" ? status : undefined;
  return {
    id: target.targetId,
    socialAccountId: target.socialAccountId,
    options: target.options === undefined ? null : { ...target.options },
    status:
      status._tag === "Pending"
        ? "pending"
        : status._tag === "Publishing"
          ? "publishing"
          : status._tag === "Published"
            ? "published"
            : status._tag === "Failed"
              ? "failed"
              : status._tag === "Unconfirmed"
                ? "unconfirmed"
                : "cancelled",
    publishedAt: published?.publishedAt ?? null,
    platformPostId: published?.platformPostId ?? null,
    permalink: published?.permalink ?? null,
    failureReason: status._tag === "Failed" ? status.reason : null,
    failureCode: status._tag === "Failed" ? status.code : null,
    unconfirmedReason: status._tag === "Unconfirmed" ? status.reason : null,
    liveParts: target.liveParts.map((part) => ({
      part: part.index,
      platformPostId: part.platformPostId,
      permalink: part.permalink,
      publishedAt: part.publishedAt,
    })),
    retryable: isRetryable(target),
    removedAt: target.removedAt ?? null,
    editedAt: target.editedAt ?? null,
  };
};

/** A post as the contract shows it. */
export const postOf = (
  postId: string,
  state: Extract<PostState, { readonly _tag: "Created" }>,
): PublicPost => {
  const { status } = state;
  const schedule = "schedule" in status ? status.schedule : null;
  return {
    id: postId,
    status: listedStatus[status._tag],
    result: status._tag === "Finished" ? status.result : null,
    scheduledAt: schedule?.at ?? null,
    timeZone: schedule?.timeZone ?? null,
    content: {
      parts: state.content.parts.map((part) => ({
        text: part.text,
        media: [...part.media],
        delaySeconds: part.delaySeconds,
        ...(part.overrides === undefined
          ? {}
          : {
              overrides: part.overrides.map((override) => ({
                ...override,
                ...(override.media === undefined ? {} : { media: [...override.media] }),
              })),
            }),
        ...(part.altTexts === undefined
          ? {}
          : { altTexts: part.altTexts.map(({ assetId, text }) => ({ mediaId: assetId, text })) }),
      })),
      ...(state.content.poll === undefined
        ? {}
        : { poll: { ...state.content.poll, choices: [...state.content.poll.choices] } }),
    },
    targets: state.targets.map(targetOf),
    approval:
      status._tag === "PendingApproval"
        ? {
            requestId: status.requestId,
            subjectHash: status.subjectHash,
            requestedBy: status.requestedBy,
          }
        : null,
    authorId: state.authorId,
    revision: state.revision,
  };
};

/**
 * The posts and approvals groups: each handler calls the publishing Api in
 * process with the request's headers, so the model's session and its
 * decisions judge the caller, then reads the post back to answer it whole.
 */
export const PostsGroupLive = HttpApiBuilder.group(PublicApi, "posts", (handlers) =>
  Effect.gen(function* () {
    const publishing = yield* PublishingApi.Client;
    const answers = yield* PostAnswers;

    /**
     * The post as it now stands, read after a command sent with strong
     * consistency: as the caller reads it, or through `answers` as the
     * command they just made answers it (`Answering.ts`).
     */
    const read = (
      postId: string,
      headers: Parameters<typeof atSurface>[1],
      from: typeof publishing = publishing,
    ) =>
      from.Details.get(PostId.make(postId), { headers: atSurface("api", headers) }).pipe(
        answer({ PostNotFound }),
        Effect.flatMap((state) =>
          state === null || state._tag !== "Created"
            ? Effect.fail(PostNotFound.make({ postId }))
            : Effect.succeed(postOf(postId, state)),
        ),
      );

    /** The workspace the request acts in, and what its idempotency key gives. */
    const prepare = Effect.fn(function* (
      request: { readonly headers: Parameters<typeof atSurface>[1] },
      headers: { readonly "peal-workspace"?: string; readonly "idempotency-key"?: string },
      operation: string,
      body: unknown,
      within?: string,
    ) {
      const workspaceId: WorkspaceId = yield* workspaceOf(
        request.headers,
        headers["peal-workspace"],
      );
      const keys = idempotency(workspaceId, operation, headers["idempotency-key"], body, within);
      const options = {
        headers: atSurface("api", request.headers),
        consistency: "strong" as const,
        ...(keys.commandId === undefined ? {} : { commandId: keys.commandId }),
      };
      return { workspaceId, keys, options };
    });

    return handlers
      .handle(
        "list",
        Effect.fn(function* ({ headers, query, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const page = yield* publishing
            .List(query.status === undefined ? {} : { status: query.status }, {
              headers: atSurface("api", request.headers),
              ...(query.limit === undefined ? {} : { take: query.limit }),
              ...(query.cursor === undefined ? {} : { after: query.cursor }),
            })
            .pipe(answer({ InvalidCursor }));
          return {
            items: page.entries.map((row) => ({
              id: row.postId,
              status: row.status,
              result: row.result,
              scheduledAt: row.scheduledAt,
              createdAt: row.createdAt,
            })),
            nextCursor: page.cursor,
          };
        }),
      )
      .handle(
        "create",
        Effect.fn(function* ({ headers, payload, request }) {
          const { workspaceId, keys, options } = yield* prepare(
            request,
            headers,
            "posts.create",
            payload,
          );
          const postId = PostId.make(keys.idOf("post"));
          const content = yield* contentOf(payload.content);
          const targets = yield* destinationsOf(payload.targets, keys.idOf);
          const exists = { PostExists: IdempotencyKeyReused, DuplicateSocialAccount };
          if (payload.schedule === undefined) {
            yield* publishing
              .CreatePost({ postId, workspaceId, content, targets }, options)
              .pipe(answer({ ...exists, ContentRejected: scheduling.ContentRejected }));
          } else {
            const { when, queueId } = yield* whenOf(payload.schedule);
            yield* publishing
              .SendPost(
                {
                  postId,
                  workspaceId,
                  content,
                  targets,
                  when,
                  queueId,
                  allowDuplicate: payload.allowDuplicate ?? false,
                },
                options,
              )
              .pipe(answer({ ...exists, ...scheduling, DuplicatePost }));
          }
          // Just written with strong consistency: a post not found now is the server's fault.
          return yield* read(postId, request.headers, answers).pipe(
            Effect.catchTag("PostNotFound", Effect.die),
          );
        }),
      )
      .handle(
        "get",
        Effect.fn(function* ({ headers, params, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          return yield* read(params.postId, request.headers);
        }),
      )
      .handle(
        "edit",
        Effect.fn(function* ({ headers, params, payload, request }) {
          // The post's own targets: one key on edits of two posts names two sets.
          const { keys, options } = yield* prepare(
            request,
            headers,
            "posts.edit",
            { params, payload },
            params.postId,
          );
          const content = yield* contentOf(payload.content);
          const targets = yield* destinationsOf(payload.targets, keys.idOf);
          yield* publishing
            .EditPost({ postId: PostId.make(params.postId), content, targets }, options)
            .pipe(
              answer({
                PostNotFound,
                InvalidTransition,
                DuplicateSocialAccount,
                ContentRejected: scheduling.ContentRejected,
              }),
            );
          return yield* read(params.postId, request.headers, answers);
        }),
      )
      .handle(
        "delete",
        Effect.fn(function* ({ headers, params, request }) {
          const { options } = yield* prepare(request, headers, "posts.delete", params);
          yield* publishing
            .DeletePost({ postId: PostId.make(params.postId) }, options)
            .pipe(answer({ PostNotFound, InvalidTransition, CallInFlight }));
        }),
      )
      .handle(
        "copy",
        Effect.fn(function* ({ headers, params, request }) {
          const { workspaceId, keys, options } = yield* prepare(
            request,
            headers,
            "posts.copy",
            params,
            params.postId,
          );
          const postId = PostId.make(keys.idOf("post"));
          yield* publishing
            .CopyPost({ postId, fromPostId: PostId.make(params.postId), workspaceId }, options)
            .pipe(answer({ PostNotFound, PostExists: IdempotencyKeyReused }));
          return yield* read(postId, request.headers, answers).pipe(
            Effect.catchTag("PostNotFound", Effect.die),
          );
        }),
      )
      .handle(
        "schedule",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const { workspaceId, options } = yield* prepare(request, headers, "posts.schedule", {
            params,
            payload,
          });
          const { when, queueId } = yield* whenOf(payload.schedule);
          yield* publishing
            .SchedulePost(
              { postId: PostId.make(params.postId), workspaceId, when, queueId },
              options,
            )
            .pipe(answer({ PostNotFound, InvalidTransition, ...scheduling }));
          return yield* read(params.postId, request.headers, answers);
        }),
      )
      .handle(
        "send",
        Effect.fn(function* ({ headers, params, request }) {
          const { workspaceId, options } = yield* prepare(request, headers, "posts.send", params);
          const { when, queueId } = yield* whenOf({ type: "now" });
          yield* publishing
            .SchedulePost(
              { postId: PostId.make(params.postId), workspaceId, when, queueId },
              options,
            )
            .pipe(answer({ PostNotFound, InvalidTransition, ...scheduling }));
          return yield* read(params.postId, request.headers, answers);
        }),
      )
      .handle(
        "unschedule",
        Effect.fn(function* ({ headers, params, request }) {
          const { options } = yield* prepare(request, headers, "posts.unschedule", params);
          yield* publishing
            .UnschedulePost({ postId: PostId.make(params.postId) }, options)
            .pipe(answer({ PostNotFound, InvalidTransition }));
          return yield* read(params.postId, request.headers, answers);
        }),
      )
      .handle(
        "cancel",
        Effect.fn(function* ({ headers, params, request }) {
          const { options } = yield* prepare(request, headers, "posts.cancel", params);
          yield* publishing
            .CancelPost({ postId: PostId.make(params.postId) }, options)
            .pipe(answer({ PostNotFound, InvalidTransition }));
          return yield* read(params.postId, request.headers, answers);
        }),
      )
      .handle(
        "tag",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const { workspaceId, options } = yield* prepare(request, headers, "posts.tag", {
            params,
            payload,
          });
          const receipt = yield* publishing
            .TagPost(
              {
                postId: PostId.make(params.postId),
                workspaceId,
                tagIds: payload.tagIds.map((id) => TagId.make(id)),
              },
              options,
            )
            .pipe(answer({ PostNotFound, TagNotFound, TooManyTags }));
          return { tagIds: [...receipt.reply.tagIds] };
        }),
      )
      .handle(
        "tags",
        Effect.fn(function* ({ headers, params, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const state = yield* publishing.PostTagList.get(PostId.make(params.postId), {
            headers: atSurface("api", request.headers),
          }).pipe(answer({ PostNotFound }));
          return { tagIds: [...(state?.tagIds ?? [])] };
        }),
      )
      .handle(
        "retryTarget",
        Effect.fn(function* ({ headers, params, request }) {
          const { options } = yield* prepare(request, headers, "posts.retryTarget", params);
          yield* publishing
            .RetryTarget(
              { postId: PostId.make(params.postId), targetId: PostTargetId.make(params.targetId) },
              options,
            )
            .pipe(answer({ PostNotFound, TargetNotFound, InvalidTransition }));
          return yield* read(params.postId, request.headers, answers);
        }),
      )
      .handle(
        "confirmTarget",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const { options } = yield* prepare(request, headers, "posts.confirmTarget", {
            params,
            payload,
          });
          yield* publishing
            .ConfirmTarget(
              {
                postId: PostId.make(params.postId),
                targetId: PostTargetId.make(params.targetId),
                found: payload.found,
                platformPostId: payload.platformPostId ?? null,
                permalink: payload.permalink ?? null,
              },
              options,
            )
            .pipe(answer({ PostNotFound, TargetNotFound, InvalidTransition }));
          return yield* read(params.postId, request.headers, answers);
        }),
      )
      .handle(
        "dropTarget",
        Effect.fn(function* ({ headers, params, request }) {
          const { options } = yield* prepare(request, headers, "posts.dropTarget", params);
          yield* publishing
            .DropTarget(
              { postId: PostId.make(params.postId), targetId: PostTargetId.make(params.targetId) },
              options,
            )
            .pipe(answer({ PostNotFound, TargetNotFound, InvalidTransition, LastTargetLeft }));
          return yield* read(params.postId, request.headers, answers);
        }),
      )
      .handle(
        "editLive",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const { workspaceId, options } = yield* prepare(request, headers, "posts.editLive", {
            params,
            payload,
          });
          yield* publishing
            .EditTarget(
              {
                postId: PostId.make(params.postId),
                workspaceId,
                targetId: PostTargetId.make(params.targetId),
                part: payload.part,
                text: payload.text,
              },
              options,
            )
            .pipe(
              answer({
                PostNotFound,
                TargetNotFound,
                NotChangeable,
                ContentRejected: scheduling.ContentRejected,
              }),
            );
          return yield* read(params.postId, request.headers, answers);
        }),
      )
      .handle(
        "unpublish",
        Effect.fn(function* ({ headers, params, request }) {
          const { options } = yield* prepare(request, headers, "posts.unpublish", params);
          yield* publishing
            .UnpublishTarget(
              { postId: PostId.make(params.postId), targetId: PostTargetId.make(params.targetId) },
              options,
            )
            .pipe(answer({ PostNotFound, TargetNotFound, NotChangeable }));
          return yield* read(params.postId, request.headers, answers);
        }),
      )
      .handle(
        "approve",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const { options } = yield* prepare(request, headers, "posts.approve", {
            params,
            payload,
          });
          yield* publishing
            .ApprovePost(
              {
                postId: PostId.make(params.postId),
                requestId: RequestId.make(payload.requestId),
                subjectHash: payload.subjectHash,
              },
              options,
            )
            .pipe(answer({ PostNotFound, ApprovalChanged, PlanLimitReached }));
          return yield* read(params.postId, request.headers, answers);
        }),
      )
      .handle(
        "reject",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const { options } = yield* prepare(request, headers, "posts.reject", { params, payload });
          yield* publishing
            .RejectPost(
              {
                postId: PostId.make(params.postId),
                requestId: RequestId.make(payload.requestId),
                subjectHash: payload.subjectHash,
              },
              options,
            )
            .pipe(answer({ PostNotFound, ApprovalChanged }));
          return yield* read(params.postId, request.headers, answers);
        }),
      );
  }),
);

/** The posts waiting for an approval: the posts' list, of that status. */
export const PendingApprovalsGroupLive = HttpApiBuilder.group(
  PublicApi,
  "pendingApprovals",
  (handlers) =>
    Effect.gen(function* () {
      const publishing = yield* PublishingApi.Client;
      return handlers.handle(
        "list",
        Effect.fn(function* ({ headers, query, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const page = yield* publishing
            .List(
              { status: "pendingApproval" },
              {
                headers: atSurface("api", request.headers),
                ...(query.limit === undefined ? {} : { take: query.limit }),
                ...(query.cursor === undefined ? {} : { after: query.cursor }),
              },
            )
            .pipe(answer({ InvalidCursor }));
          return {
            items: page.entries.map((row) => ({
              id: row.postId,
              status: row.status,
              result: row.result,
              scheduledAt: row.scheduledAt,
              createdAt: row.createdAt,
            })),
            nextCursor: page.cursor,
          };
        }),
      );
    }),
);

/** Which of a workspace's posts wait for an approval. */
export const ApprovalsGroupLive = HttpApiBuilder.group(PublicApi, "approvals", (handlers) =>
  Effect.gen(function* () {
    const publishing = yield* PublishingApi.Client;
    return handlers
      .handle(
        "get",
        Effect.fn(function* ({ headers, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const state = yield* publishing.Approvals.get(workspaceId, {
            headers: atSurface("api", request.headers),
          }).pipe(answer({}));
          return { approvals: state?.approvals ?? "never" };
        }),
      )
      .handle(
        "set",
        Effect.fn(function* ({ headers, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const keys = idempotency(
            workspaceId,
            "approvals.set",
            headers["idempotency-key"],
            payload,
          );
          const approvals = yield* decodeWith(Approvals, ["body", "approvals"])(payload.approvals);
          const receipt = yield* publishing
            .ChooseApprovals(
              { workspaceId, approvals },
              {
                headers: atSurface("api", request.headers),
                consistency: "strong",
                ...(keys.commandId === undefined ? {} : { commandId: keys.commandId }),
              },
            )
            .pipe(answer({}));
          return { approvals: receipt.reply.approvals };
        }),
      );
  }),
);
