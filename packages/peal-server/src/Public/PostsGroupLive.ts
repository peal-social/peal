import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Match from "effect/Match";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import {
  ApprovalChanged,
  CallInFlight,
  ContentRejected,
  DuplicatePost,
  DuplicateSocialAccount,
  EmptyPart,
  IdempotencyKeyReused,
  ImportKeyReused,
  ImportNotFound,
  ImportUnreadable,
  InvalidCursor,
  InvalidTransition,
  LastTargetLeft,
  NotChangeable,
  PlanLimitReached,
  PostNotFound,
  PostNotRecyclable,
  QueueHasNoRoom,
  QueueNotFound,
  RecyclingEndsTooSoon,
  RecyclingPlatformNotSupported,
  RowsRepeat,
  RowsUnreadable,
  ScheduleInPast,
  SlotNeedsTime,
  SlotTaken,
  TagNotFound,
  TargetNotFound,
  TooManyRecyclingRules,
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
import { MemberApi as MediaApi } from "peal-domain-media/MemberApi.api";
import { Approvals } from "peal-domain-publishing/Approval/ChooseApprovals.command";
import { RequestId } from "peal-domain-publishing/Approval/Request.id";
import { LiveMetadata } from "peal-domain-publishing/Change/Change";
import { ImportId, importIdOf, ImportKey } from "peal-domain-publishing/Import/Import.id";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { Content } from "peal-domain-publishing/Post/Content";
import { type PostState } from "peal-domain-publishing/Post/PostState";
import { Destination, isRetryable, type Target } from "peal-domain-publishing/Post/Target";
import { QueueId, queueOfSlot } from "peal-domain-publishing/Queue/Slot.id";
import { isRecyclingExcluded } from "peal-domain-publishing/Recycling/Exclusions";
import { RecyclingRuleId } from "peal-domain-publishing/Recycling/RecyclingRule.id";
import { Schedule, When } from "peal-domain-publishing/Schedule/Schedule";
import { TimeZone } from "peal-domain-publishing/Schedule/TimeZone";
import { fromWallClock, LocalDate, LocalTime } from "peal-domain-publishing/Schedule/WallClock";
import { TagId } from "peal-domain-publishing/Tag/Tag.id";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { isSocial } from "peal-domain-social-accounts/Platform";
import { StoredFiles } from "../Media/StoredFiles.ts";
import { PublicHttp } from "../Outbound/PublicHttp.ts";
import { randomUuid } from "../RandomIds.ts";
import { MediaAnswers, PostAnswers } from "./Answering.ts";
import { answer, atSurface, decodeWith, idempotency, workspaceOf } from "./Domain.ts";
import { importMediaFromUrl } from "./MediaImport.ts";
import {
  decodeRecyclingEnding,
  decodeRecyclingInterval,
  decodeRecyclingQueueId,
  decodeRecyclingVariants,
} from "./RecyclingGroupLive.ts";
import { defaultQueueOf } from "./Shelf.ts";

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

const targetScheduleOf = (schedule: NonNullable<PublicTarget["schedule"]>, index: number) =>
  Effect.gen(function* () {
    const path = ["body", "targets", index, "schedule"] as const;
    if (schedule.type === "at") {
      return yield* decodeWith(
        Schedule,
        path,
      )({
        at: schedule.at,
        timeZone: schedule.timeZone ?? "UTC",
      });
    }
    const [year, month, day] = schedule.date.split("-").map(Number);
    const [hour, minute] = schedule.time.split(":").map(Number);
    const parsed = yield* decodeWith(
      Schema.Struct({ date: LocalDate, time: LocalTime, timeZone: TimeZone }),
      path,
    )({ date: { year, month, day }, time: { hour, minute }, timeZone: schedule.timeZone });

    return {
      at: fromWallClock(parsed.date, parsed.time, parsed.timeZone),
      timeZone: parsed.timeZone,
    };
  });

/** The post's targets, one per social account, each with an id drawn from the request's key or fresh. */
export const destinationsOf = (
  targets: ReadonlyArray<PublicTarget>,
  idOf: (kind: string) => Effect.Effect<string>,
) =>
  Effect.gen(function* () {
    const prepared = yield* Effect.forEach(
      targets,
      (target, index) =>
        Effect.gen(function* () {
          const schedule =
            target.schedule === undefined
              ? undefined
              : yield* targetScheduleOf(target.schedule, index);

          return {
            targetId: yield* idOf(`target-${index}`),
            socialAccountId: target.socialAccountId,
            ...(target.options === undefined ? {} : { options: target.options }),
            ...(schedule === undefined ? {} : { schedule }),
          };
        }),
      { concurrency: 1 },
    );
    return yield* decodeWith(Schema.Array(Destination), ["body", "targets"])(prepared);
  });

/** When a request asks a post to go out, in the model's shape, with the queue whose time it takes. */
export const whenOf = (schedule: PublicSchedule, defaultQueueId: QueueId | null = null) => {
  const decode = decodeWith(When, ["body", "schedule"]);
  const scheduled = (when: When, queueId: QueueId | null) => ({ when, queueId });
  return Match.value(schedule).pipe(
    Match.discriminatorsExhaustive("type")({
      now: (s) =>
        decode({ _tag: "Now", timeZone: s.timeZone ?? "UTC" }).pipe(
          Effect.map((when) => scheduled(when, null)),
        ),
      at: (s) =>
        decode({
          _tag: "Instant",
          at: s.at,
          timeZone: s.timeZone ?? "UTC",
        }).pipe(
          Effect.map((when) =>
            scheduled(
              when,
              s.queueId === undefined || s.queueId === null ? null : QueueId.make(s.queueId),
            ),
          ),
        ),
      wallClock: (s) => {
        const [year, month, day] = s.date.split("-").map(Number);
        const [hour, minute] = s.time.split(":").map(Number);
        return decode({
          _tag: "WallClock",
          date: { year, month, day },
          time: { hour, minute },
          timeZone: s.timeZone,
        }).pipe(
          Effect.map((when) =>
            scheduled(
              when,
              s.queueId === undefined || s.queueId === null ? null : QueueId.make(s.queueId),
            ),
          ),
        );
      },
      nextSlot: (s) =>
        decode({ _tag: "NextSlot" }).pipe(
          Effect.map((when) =>
            scheduled(when, s.queueId === undefined ? defaultQueueId : QueueId.make(s.queueId)),
          ),
        ),
    }),
  );
};

export const listedStatus = {
  Draft: "draft",
  PendingApproval: "pendingApproval",
  Scheduled: "scheduled",
  Publishing: "publishing",
  Finished: "finished",
  Cancelled: "cancelled",
} as const;

const targetStatusByTag: Record<Target["status"]["_tag"], PublicPost["targets"][number]["status"]> =
  {
    Pending: "pending",
    Publishing: "publishing",
    Published: "published",
    Failed: "failed",
    Unconfirmed: "unconfirmed",
    Cancelled: "cancelled",
  };

const targetOf = (target: Target, postSchedule: Schedule | null): PublicPost["targets"][number] => {
  const { status } = target;
  const published = status._tag === "Published" ? status : undefined;
  const effectiveSchedule = target.schedule ?? postSchedule;
  return {
    id: target.targetId,
    socialAccountId: target.socialAccountId,
    options: target.options === undefined ? null : { ...target.options },
    scheduledAt: effectiveSchedule?.at ?? null,
    timeZone: effectiveSchedule?.timeZone ?? null,
    status: targetStatusByTag[status._tag],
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
    pinned: target.pinned ?? null,
    commentsEnabled: target.commentsEnabled ?? null,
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
    targets: state.targets.map((target) => targetOf(target, schedule)),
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
    const media = yield* MediaApi.Client;
    const mediaAnswers = yield* MediaAnswers;
    const socialAccountsInternal = yield* SocialAccountsInternalApi.Client;
    const files = yield* StoredFiles;
    const http = yield* PublicHttp;

    const isInlineUrl = (value: string) => /^https?:\/\//iu.test(value);

    /**
     * Resolves any inline public URLs in `part.media`, `part.mediaUrls`, or
     * `part.overrides[].media` by importing and probing them into the
     * workspace media library under deterministic idempotency-derived ids.
     */
    const resolveInlineMedia = Effect.fn(function* (
      content: PublicContent,
      workspaceId: WorkspaceId,
      keys: Effect.Success<ReturnType<typeof idempotency>>,
      requestHeaders: Parameters<typeof atSurface>[1],
    ) {
      let urlIndex = 0;
      const importOne = (spec: {
        readonly url: string;
        readonly fileName?: string;
        readonly altText?: string;
      }) => {
        const idx = urlIndex++;
        return Effect.flatMap(keys.idOf(`inline-media-${idx}`), (drawn) => {
          const assetId = MediaAssetId.make(drawn);
          return importMediaFromUrl({
            workspaceId,
            assetId,
            url: spec.url,
            ...(spec.fileName === undefined ? {} : { fileName: spec.fileName }),
            ...(spec.altText === undefined ? {} : { altText: spec.altText }),
            ...(keys.commandId === undefined
              ? {}
              : { commandId: `${keys.commandId}-media-${idx}` }),
            headers: requestHeaders,
            waitForReady: true,
          }).pipe(
            Effect.provideService(MediaApi.Client, media),
            Effect.provideService(MediaAnswers, mediaAnswers),
            Effect.provideService(StoredFiles, files),
            Effect.provideService(PublicHttp, http),
          );
        });
      };

      const parts = yield* Effect.forEach(
        content.parts,
        (part) =>
          Effect.gen(function* () {
            const resolvedMedia: Array<string> = [];
            const resolvedAlts: Array<{ readonly mediaId: string; readonly text: string }> = [
              ...(part.altTexts ?? []),
            ];
            for (const entry of part.media ?? []) {
              if (isInlineUrl(entry)) {
                const imported = yield* importOne({ url: entry });
                resolvedMedia.push(imported.id);
              } else {
                resolvedMedia.push(entry);
              }
            }
            for (const entry of part.mediaUrls ?? []) {
              const imported = yield* importOne(entry);
              resolvedMedia.push(imported.id);
              if (entry.altText !== undefined) {
                resolvedAlts.push({ mediaId: imported.id, text: entry.altText });
              }
            }
            const overrides =
              part.overrides === undefined
                ? undefined
                : yield* Effect.forEach(
                    part.overrides,
                    (override) =>
                      Effect.gen(function* () {
                        if (override.media === undefined) return override;
                        const overrideMedia: Array<string> = [];
                        for (const entry of override.media) {
                          if (isInlineUrl(entry)) {
                            const imported = yield* importOne({ url: entry });
                            overrideMedia.push(imported.id);
                          } else {
                            overrideMedia.push(entry);
                          }
                        }

                        return { ...override, media: overrideMedia };
                      }),
                    { concurrency: 1 },
                  );

            return {
              text: part.text,
              media: resolvedMedia,
              ...(part.delaySeconds === undefined ? {} : { delaySeconds: part.delaySeconds }),
              ...(overrides === undefined ? {} : { overrides }),
              ...(resolvedAlts.length === 0 ? {} : { altTexts: resolvedAlts }),
            };
          }),
        { concurrency: 1 },
      );

      return {
        parts,
        ...(content.poll === undefined ? {} : { poll: content.poll }),
      } satisfies PublicContent;
    });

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
    const prepare = <T>(
      request: { readonly headers: Parameters<typeof atSurface>[1] },
      headers: { readonly "peal-workspace"?: string; readonly "idempotency-key"?: string },
      operation: string,
      body: T,
      within?: string,
    ) =>
      Effect.gen(function* () {
        const workspaceId: WorkspaceId = yield* workspaceOf(
          request.headers,
          headers["peal-workspace"],
        );
        const keys = yield* idempotency(
          workspaceId,
          operation,
          headers["idempotency-key"],
          body,
          within,
        );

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
          const rawPostId = yield* keys.idOf("post");
          const postId = PostId.make(rawPostId);
          const resolved = yield* resolveInlineMedia(
            payload.content,
            workspaceId,
            keys,
            request.headers,
          );
          const content = yield* contentOf(resolved);
          const targets = yield* destinationsOf(payload.targets, keys.idOf);
          const exists = {
            PostExists: IdempotencyKeyReused,
            CommandIdReused: IdempotencyKeyReused,
            DuplicateSocialAccount,
          };
          if (payload.recycling !== undefined && payload.schedule === undefined) {
            return yield* PostNotRecyclable.make({ postId, reason: "draft" });
          }
          const inlineRecycling =
            payload.recycling === undefined
              ? undefined
              : {
                  interval: yield* decodeRecyclingInterval(payload.recycling.interval, [
                    "body",
                    "recycling",
                    "interval",
                  ]),
                  ending: yield* decodeRecyclingEnding(payload.recycling.ending, [
                    "body",
                    "recycling",
                    "ending",
                  ]),
                  variants: yield* decodeRecyclingVariants(payload.recycling.variants, [
                    "body",
                    "recycling",
                    "variants",
                  ]),
                  queueId: yield* decodeRecyclingQueueId(payload.recycling.queueId, [
                    "body",
                    "recycling",
                    "queueId",
                  ]),
                };
          if (inlineRecycling !== undefined) {
            const excluded = new Set<string>();
            const uniqueAccountIds = [...new Set(targets.map((target) => target.socialAccountId))];
            const accesses = yield* Effect.forEach(
              uniqueAccountIds,
              (socialAccountId) =>
                socialAccountsInternal.Access.get(socialAccountId, { atLeast: [] }).pipe(
                  Effect.orDie,
                ),
              { concurrency: 8 },
            );
            for (const access of accesses) {
              if (
                access !== null &&
                access._tag === "Connected" &&
                access.workspaceId === workspaceId &&
                isSocial(access.platform) &&
                isRecyclingExcluded(access.platform)
              ) {
                excluded.add(access.platform);
              }
            }
            if (excluded.size > 0) {
              return yield* RecyclingPlatformNotSupported.make({
                postId,
                platforms: [...excluded].toSorted(),
              });
            }
          }
          let recyclingRuleId: RecyclingRuleId | undefined;
          if (payload.schedule === undefined) {
            yield* publishing
              .CreatePost({ postId, workspaceId, content, targets }, options)
              .pipe(answer({ ...exists, ContentRejected: scheduling.ContentRejected }));
          } else {
            const defaultQueueId =
              payload.schedule.type === "nextSlot" && payload.schedule.queueId === undefined
                ? yield* defaultQueueOf(workspaceId, request.headers, answers)
                : null;
            const { when, queueId } = yield* whenOf(payload.schedule, defaultQueueId);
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
            if (inlineRecycling !== undefined) {
              const rawRuleId = yield* keys.idOf("recycling-rule");
              const ruleId = RecyclingRuleId.make(rawRuleId);
              const recyclingOptions = {
                ...options,
                ...(options.commandId === undefined
                  ? {}
                  : { commandId: `${options.commandId}/recycling` }),
              };
              yield* publishing
                .StartRecycling(
                  {
                    ruleId,
                    workspaceId,
                    postId,
                    interval: inlineRecycling.interval,
                    ending: inlineRecycling.ending,
                    variants: inlineRecycling.variants,
                    queueId: inlineRecycling.queueId,
                  },
                  recyclingOptions,
                )
                .pipe(
                  answer({
                    RecyclingRuleExists: () => IdempotencyKeyReused.make({}),
                    CommandIdReused: IdempotencyKeyReused,
                    PostNotFound: () => PostNotRecyclable.make({ postId, reason: "draft" }),
                    PostNotRecyclable,
                    RecyclingPlatformNotSupported,
                    QueueNotFound,
                    RecyclingEndsTooSoon,
                    TooManyRecyclingRules,
                  }),
                );
              recyclingRuleId = ruleId;
            }
          }
          // Just written with strong consistency: a post not found now is the server's fault.
          const post = yield* read(postId, request.headers, answers).pipe(
            Effect.catchTag("PostNotFound", Effect.die),
          );

          return recyclingRuleId === undefined ? post : { ...post, recyclingRuleId };
        }),
      )
      .handle(
        "bulkImport",
        Effect.fn(function* ({ headers, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const rawKey = payload.importKey ?? headers["idempotency-key"] ?? (yield* randomUuid);
          const importKey = yield* decodeWith(ImportKey, ["body", "importKey"])(rawKey);
          const asCaller = { headers: atSurface("api", request.headers) };
          if (payload.dryRun === true) {
            const checked = yield* publishing
              .CheckImport({ workspaceId, importKey, csv: payload.csv }, asCaller)
              .pipe(
                answer({
                  ImportUnreadable: (rejection: {
                    readonly fault: {
                      readonly column: string | null;
                      readonly problem:
                        | "empty"
                        | "missingColumn"
                        | "repeatedColumn"
                        | "strayQuote"
                        | "tooManyRows"
                        | "unknownColumn"
                        | "unterminatedQuote";
                    };
                  }) => ImportUnreadable.make({ fault: { ...rejection.fault } }),
                }),
              );
            return {
              dryRun: true as const,
              importId: checked.importId,
              rows: checked.rows.map((row) =>
                row._tag === "Unreadable"
                  ? {
                      status: "unreadable" as const,
                      row: row.row,
                      problems: row.problems.map((p) => ({ ...p })),
                      cellCount: row.cellCount === null ? null : { ...row.cellCount },
                    }
                  : {
                      status: "checked" as const,
                      row: row.row,
                      postId: row.postId,
                      sendable: row.verdict.sendable,
                      emptyParts: [...row.verdict.emptyParts],
                      unknownSocialAccounts: [...row.verdict.unknownSocialAccounts],
                      unknownMedia: [...row.verdict.unknownMedia],
                      violations: row.verdict.violations.map((v) => ({ ...v })),
                      duplicates: row.verdict.duplicates.map((d) => ({ ...d })),
                      awaitsApproval: row.verdict.awaitsApproval,
                      repeats:
                        row.repeats === null
                          ? null
                          : {
                              earlier: row.repeats.earlier,
                              socialAccountIds: [...row.repeats.socialAccountIds],
                            },
                    },
              ),
            };
          }
          const keys = yield* idempotency(
            workspaceId,
            "posts.bulkImport",
            headers["idempotency-key"] ?? payload.importKey,
            { importKey, csv: payload.csv },
          );
          const receipt = yield* publishing
            .ImportPosts(
              { workspaceId, importKey, csv: payload.csv },
              {
                ...asCaller,
                consistency: "strong",
                ...(keys.commandId === undefined ? {} : { commandId: keys.commandId }),
              },
            )
            .pipe(
              answer({
                ImportUnreadable: (rejection: {
                  readonly fault: {
                    readonly column: string | null;
                    readonly problem:
                      | "empty"
                      | "missingColumn"
                      | "repeatedColumn"
                      | "strayQuote"
                      | "tooManyRows"
                      | "unknownColumn"
                      | "unterminatedQuote";
                  };
                }) => ImportUnreadable.make({ fault: { ...rejection.fault } }),
                RowsUnreadable: (rejection: {
                  readonly rows: ReadonlyArray<{
                    readonly row: number;
                    readonly problems: ReadonlyArray<{
                      readonly column: string;
                      readonly problem: "invalid" | "missing";
                    }>;
                    readonly cellCount: {
                      readonly expected: number;
                      readonly found: number;
                    } | null;
                  }>;
                }) =>
                  RowsUnreadable.make({
                    rows: rejection.rows.map((r) => ({
                      row: r.row,
                      problems: r.problems.map((p) => ({ ...p })),
                      cellCount: r.cellCount === null ? null : { ...r.cellCount },
                    })),
                  }),
                RowsRepeat: (rejection: {
                  readonly rows: ReadonlyArray<{
                    readonly row: number;
                    readonly earlier: number;
                    readonly socialAccountIds: ReadonlyArray<string>;
                  }>;
                }) =>
                  RowsRepeat.make({
                    rows: rejection.rows.map((r) => ({
                      row: r.row,
                      earlier: r.earlier,
                      socialAccountIds: [...r.socialAccountIds],
                    })),
                  }),
                ImportKeyReused,
                CommandIdReused: () =>
                  ImportKeyReused.make({ importId: importIdOf(workspaceId, importKey) }),
              }),
            );

          return {
            dryRun: false as const,
            importId: receipt.reply.importId,
            rows: receipt.reply.rows,
          };
        }),
      )
      .handle(
        "getBulkImport",
        Effect.fn(function* ({ headers, params, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const decoded = Schema.decodeOption(ImportId)(params.importId);
          if (decoded._tag === "None") {
            return yield* ImportNotFound.make({ importId: params.importId });
          }
          const state = yield* publishing.ImportProgress.get(decoded.value, {
            headers: atSurface("api", request.headers),
          }).pipe(answer({ ImportNotFound }));
          if (state === null || state._tag !== "Accepted") {
            return yield* ImportNotFound.make({ importId: params.importId });
          }

          return {
            id: decoded.value,
            importKey: state.importKey,
            importedBy: state.importedBy,
            acceptedAt: state.acceptedAt,
            rows: state.rows,
            done: state.done,
            outcomes: state.outcomes.map((outcome) =>
              outcome._tag === "Sent"
                ? { status: "sent" as const, row: outcome.row, postId: outcome.postId }
                : {
                    status: "refused" as const,
                    row: outcome.row,
                    postId: outcome.postId,
                    rejection: Record.fromEntries(Object.entries(outcome.rejection)),
                  },
            ),
          };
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
          const { workspaceId, keys, options } = yield* prepare(
            request,
            headers,
            "posts.edit",
            { params, payload },
            params.postId,
          );
          const resolved = yield* resolveInlineMedia(
            payload.content,
            workspaceId,
            keys,
            request.headers,
          );
          const content = yield* contentOf(resolved);
          const targets = yield* destinationsOf(payload.targets, keys.idOf);
          const postId = PostId.make(params.postId);

          if (payload.schedule !== undefined && payload.schedule !== null) {
            const defaultQueueId =
              payload.schedule.type === "nextSlot" && payload.schedule.queueId === undefined
                ? yield* defaultQueueOf(workspaceId, request.headers, answers)
                : null;
            const { when, queueId } = yield* whenOf(payload.schedule, defaultQueueId);
            yield* publishing
              .RevisePost(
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
              .pipe(
                answer({
                  PostNotFound,
                  InvalidTransition,
                  DuplicateSocialAccount,
                  DuplicatePost,
                  CommandIdReused: IdempotencyKeyReused,
                  ...scheduling,
                }),
              );
            return yield* read(params.postId, request.headers, answers);
          }

          const current = yield* answers.Details.get(postId, {
            headers: atSurface("api", request.headers),
          }).pipe(answer({ PostNotFound }));

          if (
            payload.schedule === null &&
            current !== null &&
            current._tag === "Created" &&
            (current.status._tag === "Scheduled" || current.status._tag === "PendingApproval")
          ) {
            yield* publishing
              .UnschedulePost({ postId }, { headers: options.headers, consistency: "strong" })
              .pipe(answer({ PostNotFound, InvalidTransition }));
          } else if (
            payload.schedule === undefined &&
            current !== null &&
            current._tag === "Created" &&
            (current.status._tag === "Scheduled" || current.status._tag === "PendingApproval")
          ) {
            yield* publishing
              .RevisePost(
                {
                  postId,
                  workspaceId,
                  content,
                  targets,
                  when: {
                    _tag: "Instant",
                    at: current.status.schedule.at,
                    timeZone: current.status.schedule.timeZone,
                  },
                  queueId: current.status.slot === null ? null : queueOfSlot(current.status.slot),
                  allowDuplicate: payload.allowDuplicate ?? false,
                },
                options,
              )
              .pipe(
                answer({
                  PostNotFound,
                  InvalidTransition,
                  DuplicateSocialAccount,
                  DuplicatePost,
                  CommandIdReused: IdempotencyKeyReused,
                  ...scheduling,
                }),
              );
            return yield* read(params.postId, request.headers, answers);
          }

          yield* publishing.EditPost({ postId, content, targets }, options).pipe(
            answer({
              PostNotFound,
              InvalidTransition,
              DuplicateSocialAccount,
              CommandIdReused: IdempotencyKeyReused,
              ContentRejected: scheduling.ContentRejected,
            }),
          );
          return yield* read(params.postId, request.headers, answers);
        }),
      )
      .handle(
        "delete",
        Effect.fn(function* ({ headers, params, request }) {
          const { options } = yield* prepare(
            request,
            headers,
            "posts.delete",
            params,
            params.postId,
          );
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
          const rawPostId = yield* keys.idOf("post");
          const postId = PostId.make(rawPostId);
          yield* publishing
            .CopyPost({ postId, fromPostId: PostId.make(params.postId), workspaceId }, options)
            .pipe(
              answer({
                PostNotFound,
                PostExists: IdempotencyKeyReused,
                CommandIdReused: IdempotencyKeyReused,
              }),
            );
          return yield* read(postId, request.headers, answers).pipe(
            Effect.catchTag("PostNotFound", Effect.die),
          );
        }),
      )
      .handle(
        "schedule",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const { workspaceId, options } = yield* prepare(
            request,
            headers,
            "posts.schedule",
            {
              params,
              payload,
            },
            params.postId,
          );
          const defaultQueueId =
            payload.schedule.type === "nextSlot" && payload.schedule.queueId === undefined
              ? yield* defaultQueueOf(workspaceId, request.headers, answers)
              : null;
          const { when, queueId } = yield* whenOf(payload.schedule, defaultQueueId);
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
          const { workspaceId, options } = yield* prepare(
            request,
            headers,
            "posts.send",
            params,
            params.postId,
          );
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
          const { options } = yield* prepare(
            request,
            headers,
            "posts.unschedule",
            params,
            params.postId,
          );
          yield* publishing
            .UnschedulePost({ postId: PostId.make(params.postId) }, options)
            .pipe(answer({ PostNotFound, InvalidTransition }));
          return yield* read(params.postId, request.headers, answers);
        }),
      )
      .handle(
        "cancel",
        Effect.fn(function* ({ headers, params, request }) {
          const { options } = yield* prepare(
            request,
            headers,
            "posts.cancel",
            params,
            params.postId,
          );
          yield* publishing
            .CancelPost({ postId: PostId.make(params.postId) }, options)
            .pipe(answer({ PostNotFound, InvalidTransition }));
          return yield* read(params.postId, request.headers, answers);
        }),
      )
      .handle(
        "tag",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const { workspaceId, options } = yield* prepare(
            request,
            headers,
            "posts.tag",
            {
              params,
              payload,
            },
            params.postId,
          );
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
        "retry",
        Effect.fn(function* ({ headers, params, request }) {
          const { options } = yield* prepare(
            request,
            headers,
            "posts.retry",
            params,
            params.postId,
          );
          yield* publishing
            .RetryPost({ postId: PostId.make(params.postId) }, options)
            .pipe(answer({ PostNotFound, InvalidTransition }));
          return yield* read(params.postId, request.headers, answers);
        }),
      )
      .handle(
        "retryTarget",
        Effect.fn(function* ({ headers, params, request }) {
          const { options } = yield* prepare(
            request,
            headers,
            "posts.retryTarget",
            params,
            `${params.postId}:${params.targetId}`,
          );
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
          const { options } = yield* prepare(
            request,
            headers,
            "posts.confirmTarget",
            {
              params,
              payload,
            },
            `${params.postId}:${params.targetId}`,
          );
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
          const { options } = yield* prepare(
            request,
            headers,
            "posts.dropTarget",
            params,
            `${params.postId}:${params.targetId}`,
          );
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
          const { workspaceId, options } = yield* prepare(
            request,
            headers,
            "posts.editLive",
            {
              params,
              payload,
            },
            `${params.postId}:${params.targetId}`,
          );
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
          const { options } = yield* prepare(
            request,
            headers,
            "posts.unpublish",
            params,
            `${params.postId}:${params.targetId}`,
          );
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
        "pinTarget",
        Effect.fn(function* ({ headers, params, request }) {
          const { options } = yield* prepare(
            request,
            headers,
            "posts.pinTarget",
            params,
            `${params.postId}:${params.targetId}`,
          );
          yield* publishing
            .PinTarget(
              { postId: PostId.make(params.postId), targetId: PostTargetId.make(params.targetId) },
              options,
            )
            .pipe(answer({ PostNotFound, TargetNotFound, NotChangeable }));
          return yield* read(params.postId, request.headers, answers);
        }),
      )
      .handle(
        "unpinTarget",
        Effect.fn(function* ({ headers, params, request }) {
          const { options } = yield* prepare(
            request,
            headers,
            "posts.unpinTarget",
            params,
            `${params.postId}:${params.targetId}`,
          );
          yield* publishing
            .UnpinTarget(
              { postId: PostId.make(params.postId), targetId: PostTargetId.make(params.targetId) },
              options,
            )
            .pipe(answer({ PostNotFound, TargetNotFound, NotChangeable }));
          return yield* read(params.postId, request.headers, answers);
        }),
      )
      .handle(
        "setCommentsEnabled",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const { options } = yield* prepare(
            request,
            headers,
            "posts.setCommentsEnabled",
            {
              params,
              payload,
            },
            `${params.postId}:${params.targetId}`,
          );
          yield* publishing
            .SetCommentsEnabled(
              {
                postId: PostId.make(params.postId),
                targetId: PostTargetId.make(params.targetId),
                enabled: payload.enabled,
              },
              options,
            )
            .pipe(answer({ PostNotFound, TargetNotFound, NotChangeable }));
          return yield* read(params.postId, request.headers, answers);
        }),
      )
      .handle(
        "updateTargetMetadata",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const { options } = yield* prepare(
            request,
            headers,
            "posts.updateTargetMetadata",
            {
              params,
              payload,
            },
            `${params.postId}:${params.targetId}`,
          );
          const metadata = yield* decodeWith(LiveMetadata, ["body"])(payload);
          yield* publishing
            .UpdateTargetMetadata(
              {
                postId: PostId.make(params.postId),
                targetId: PostTargetId.make(params.targetId),
                metadata,
              },
              options,
            )
            .pipe(answer({ PostNotFound, TargetNotFound, NotChangeable }));
          return yield* read(params.postId, request.headers, answers);
        }),
      )
      .handle(
        "approve",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const { options } = yield* prepare(
            request,
            headers,
            "posts.approve",
            {
              params,
              payload,
            },
            params.postId,
          );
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
          const { options } = yield* prepare(
            request,
            headers,
            "posts.reject",
            { params, payload },
            params.postId,
          );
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
          const keys = yield* idempotency(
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
