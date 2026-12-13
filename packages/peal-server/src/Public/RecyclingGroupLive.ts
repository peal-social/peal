import type * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import type * as Headers from "effect/http/Headers";
import * as Schema from "effect/Schema";
import {
  IdempotencyKeyReused,
  PostNotFound,
  PostNotRecyclable,
  QueueNotFound,
  RecyclingEndsTooSoon,
  RecyclingPlatformNotSupported,
  RecyclingRuleEnded,
  RecyclingRuleNotFound,
  TooManyRecyclingRules,
} from "peal-contract/Errors";
import { PublicApi } from "peal-contract/PublicApi";
import type {
  RecyclingEndingInputSchema,
  RecyclingIntervalSchema,
  RecyclingVariantInputSchema,
} from "peal-contract/RecyclingGroup";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { QueueId } from "peal-domain-publishing/Queue/Slot.id";
import { Ending, Interval } from "peal-domain-publishing/Recycling/Interval";
import { RecyclingRuleId } from "peal-domain-publishing/Recycling/RecyclingRule.id";
import type { Kept } from "peal-domain-publishing/Recycling/RuleState";
import { Variants } from "peal-domain-publishing/Recycling/Variant";
import { LocalDate } from "peal-domain-publishing/Schedule/WallClock";
import { formatLocalDate } from "peal-domain-publishing/Schedule/Week";
import { PostId } from "peal-domain-shared/Post.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { PostAnswers } from "./Answering.ts";
import { answer, atSurface, decodeWith, idempotency, workspaceOf } from "./Domain.ts";
import { shelfOf } from "./Shelf.ts";

// Evergreen recycling rules (`/api/v1/recycling`): calls the publishing model's
// recycling commands and reads `RecyclingCard` / `Shelf` in process.

type PublishingClient = Domain.Api.ClientOf<typeof PublishingApi>;

const prepare = <T>(
  requestHeaders: Headers.Headers,
  headers: { readonly "peal-workspace"?: string; readonly "idempotency-key"?: string },
  operation: string,
  body: T,
  within?: string,
) =>
  Effect.gen(function* () {
    const workspaceId: WorkspaceId = yield* workspaceOf(requestHeaders, headers["peal-workspace"]);
    const keys = yield* idempotency(
      workspaceId,
      operation,
      headers["idempotency-key"],
      body,
      within,
    );

    return {
      workspaceId,
      idOf: keys.idOf,
      options: {
        headers: atSurface("api", requestHeaders),
        consistency: "strong" as const,
        ...(keys.commandId === undefined ? {} : { commandId: keys.commandId }),
      },
    };
  });

const parseLocalDate = (raw: string, path: ReadonlyArray<string | number>) => {
  const [year, month, day] = raw.split("-").map(Number);
  return decodeWith(LocalDate, path)({ year, month, day });
};

export const decodeRecyclingInterval = (
  input: typeof RecyclingIntervalSchema.Type,
  path: ReadonlyArray<string | number> = ["body", "interval"],
) => decodeWith(Interval, path)(input);

export const decodeRecyclingEnding = (
  input: typeof RecyclingEndingInputSchema.Type | undefined,
  path: ReadonlyArray<string | number> = ["body", "ending"],
) =>
  Effect.gen(function* () {
    const until =
      input?.until === undefined || input.until === null
        ? null
        : yield* parseLocalDate(input.until, [...path, "until"]);
    return yield* decodeWith(
      Ending,
      path,
    )({
      count: input?.count ?? null,
      until,
    });
  });

export const decodeRecyclingVariants = (
  input: ReadonlyArray<typeof RecyclingVariantInputSchema.Type> | undefined,
  path: ReadonlyArray<string | number> = ["body", "variants"],
) =>
  decodeWith(
    Variants,
    path,
  )(
    (input ?? []).map((each) => ({
      text: each.text,
      overrides: [...(each.overrides ?? [])],
    })),
  );

export const decodeRecyclingQueueId = (
  input: string | null | undefined,
  path: ReadonlyArray<string | number> = ["body", "queueId"],
) =>
  input === undefined || input === null ? Effect.succeed(null) : decodeWith(QueueId, path)(input);

const ruleFrom = (id: string, state: Kept) => {
  let status: "active" | "paused" | "ended";
  if (state.status._tag === "Active") {
    status = "active";
  } else if (state.status._tag === "Paused") {
    status = "paused";
  } else {
    status = "ended";
  }
  return {
    id,
    sourcePostId: state.sourcePostId,
    status,
    endReason: state.status._tag === "Ended" ? state.status.reason : null,
    anchorAt: state.anchorAt,
    timeZone: state.timeZone,
    interval: { count: state.interval.count, unit: state.interval.unit },
    ending: {
      count: state.ending.count,
      until: state.ending.until === null ? null : formatLocalDate(state.ending.until),
    },
    variants: state.variants.map((variant) => ({
      text: variant.text,
      overrides: variant.overrides.map((override) => ({
        socialAccountId: override.socialAccountId,
        text: override.text,
      })),
    })),
    queueId: state.queueId,
    made: state.made,
    lastDueAt: state.lastDueAt,
    nextDueAt: state.nextDueAt,
    pausedAt: state.status._tag === "Paused" ? state.status.pausedAt : null,
    endedAt: state.status._tag === "Ended" ? state.status.endedAt : null,
    resumptions: state.resumptions,
  };
};

const readCard = (ruleId: string, headers: Headers.Headers, publishing: PublishingClient) =>
  Effect.gen(function* () {
    const parsed = Schema.decodeOption(RecyclingRuleId)(ruleId);
    if (parsed._tag === "None") return yield* RecyclingRuleNotFound.make({ ruleId });
    const state = yield* publishing.RecyclingCard.get(parsed.value, {
      headers: atSurface("api", headers),
    }).pipe(answer({ RecyclingRuleNotFound }));
    if (state === null || state._tag !== "Kept") {
      return yield* RecyclingRuleNotFound.make({ ruleId });
    }

    return { id: parsed.value, state };
  });

const readRule = (ruleId: string, headers: Headers.Headers, publishing: PublishingClient) =>
  readCard(ruleId, headers, publishing).pipe(Effect.map(({ id, state }) => ruleFrom(id, state)));

const startRefusals = {
  RecyclingRuleExists: () => IdempotencyKeyReused.make({}),
  PostNotFound,
  PostNotRecyclable,
  RecyclingPlatformNotSupported,
  QueueNotFound,
  RecyclingEndsTooSoon,
  TooManyRecyclingRules,
};

export const RecyclingGroupLive = HttpApiBuilder.group(
  PublicApi,
  "recycling",
  Effect.fn(function* (handlers) {
    const publishing = yield* PublishingApi.Client;
    const answers = yield* PostAnswers;

    return handlers
      .handle(
        "list",
        Effect.fn(function* ({ headers, query, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const shelf = yield* shelfOf(workspaceId, request.headers);
          const filter = query.status;
          const activeIds = shelf === null ? [] : shelf.recyclingRule;
          const endedIds = shelf === null ? [] : shelf.endedRecyclingRule;
          let ids = activeIds;
          if (filter === "ended") {
            ids = endedIds;
          } else if (filter === "all") {
            ids = [...new Set([...activeIds, ...endedIds])];
          }
          const cards = yield* Effect.forEach(
            ids,
            (id) =>
              readRule(id, request.headers, publishing).pipe(
                Effect.map((rule) => [rule]),
                Effect.catchTag("RecyclingRuleNotFound", () => Effect.succeed([])),
              ),
            { concurrency: 8 },
          );

          const items = cards
            .flat()
            .filter((rule) =>
              filter === undefined || filter === "all" ? true : rule.status === filter,
            );
          return { items };
        }),
      )
      .handle(
        "create",
        Effect.fn(function* ({ headers, payload, request }) {
          const { workspaceId, idOf, options } = yield* prepare(
            request.headers,
            headers,
            "recycling.create",
            payload,
          );
          const rawRuleId = yield* idOf("recycling-rule");
          const ruleId = RecyclingRuleId.make(rawRuleId);
          const postId = yield* decodeWith(PostId, ["body", "postId"])(payload.postId);
          const interval = yield* decodeRecyclingInterval(payload.interval);
          const ending = yield* decodeRecyclingEnding(payload.ending);
          const variants = yield* decodeRecyclingVariants(payload.variants);
          const queueId = yield* decodeRecyclingQueueId(payload.queueId);
          yield* publishing
            .StartRecycling(
              { ruleId, workspaceId, postId, interval, ending, variants, queueId },
              options,
            )
            .pipe(answer(startRefusals));
          return yield* readRule(ruleId, request.headers, answers).pipe(
            Effect.catchTag("RecyclingRuleNotFound", Effect.die),
          );
        }),
      )
      .handle(
        "get",
        Effect.fn(function* ({ headers, params, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          return yield* readRule(params.ruleId, request.headers, publishing);
        }),
      )
      .handle(
        "update",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const { options } = yield* prepare(
            request.headers,
            headers,
            "recycling.update",
            payload,
            params.ruleId,
          );
          const current = yield* readCard(params.ruleId, request.headers, answers);
          const ending =
            payload.ending === undefined
              ? current.state.ending
              : yield* decodeRecyclingEnding(payload.ending);
          const variants =
            payload.variants === undefined
              ? current.state.variants
              : yield* decodeRecyclingVariants(payload.variants);
          yield* publishing
            .ChangeRecycling({ ruleId: current.id, ending, variants }, options)
            .pipe(answer({ RecyclingRuleNotFound, RecyclingRuleEnded, RecyclingEndsTooSoon }));
          return yield* readRule(current.id, request.headers, answers);
        }),
      )
      .handle(
        "pause",
        Effect.fn(function* ({ headers, params, request }) {
          const { options } = yield* prepare(
            request.headers,
            headers,
            "recycling.pause",
            null,
            params.ruleId,
          );
          const parsed = Schema.decodeOption(RecyclingRuleId)(params.ruleId);
          if (parsed._tag === "None") {
            return yield* RecyclingRuleNotFound.make({ ruleId: params.ruleId });
          }
          yield* publishing
            .PauseRecycling({ ruleId: parsed.value }, options)
            .pipe(answer({ RecyclingRuleNotFound, RecyclingRuleEnded }));
          return yield* readRule(parsed.value, request.headers, answers);
        }),
      )
      .handle(
        "resume",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const { workspaceId, options } = yield* prepare(
            request.headers,
            headers,
            "recycling.resume",
            payload,
            params.ruleId,
          );
          const current = yield* readCard(params.ruleId, request.headers, answers);
          const variants =
            payload.variants === undefined || payload.variants === null
              ? null
              : yield* decodeRecyclingVariants(payload.variants);
          yield* publishing
            .ResumeRecycling(
              {
                ruleId: current.id,
                workspaceId,
                postId: current.state.sourcePostId,
                variants,
              },
              options,
            )
            .pipe(
              answer({
                RecyclingRuleNotFound,
                RecyclingRuleEnded,
                RecyclingEndsTooSoon,
                PostNotRecyclable,
                RecyclingPlatformNotSupported,
                TooManyRecyclingRules,
              }),
            );
          return yield* readRule(current.id, request.headers, answers);
        }),
      )
      .handle(
        "stop",
        Effect.fn(function* ({ headers, params, request }) {
          const { options } = yield* prepare(
            request.headers,
            headers,
            "recycling.stop",
            null,
            params.ruleId,
          );
          const parsed = Schema.decodeOption(RecyclingRuleId)(params.ruleId);
          if (parsed._tag === "None") {
            return yield* RecyclingRuleNotFound.make({ ruleId: params.ruleId });
          }
          yield* publishing
            .StopRecycling({ ruleId: parsed.value }, options)
            .pipe(answer({ RecyclingRuleNotFound }));
          return yield* readRule(parsed.value, request.headers, answers);
        }),
      );
  }),
);
