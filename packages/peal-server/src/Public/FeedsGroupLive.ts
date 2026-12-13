import type * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import type * as Headers from "effect/http/Headers";
import * as Schema from "effect/Schema";
import {
  FeedAddressRefused,
  FeedNotFound,
  FeedReadsLimited,
  FeedTemplateInvalid,
  IdempotencyKeyReused,
  TooManyFeeds,
} from "peal-contract/Errors";
import type { FeedModeInputSchema, FeedSocialAccountSchema } from "peal-contract/FeedsGroup";
import { PublicApi } from "peal-contract/PublicApi";
import { FeedAddress } from "peal-domain-publishing/Feeds/Address";
import { FeedDetails } from "peal-domain-publishing/Feeds/CreateFeed.command";
import { FeedId } from "peal-domain-publishing/Feeds/Feed.id";
import type { Following } from "peal-domain-publishing/Feeds/FeedState";
import { defaultTemplate } from "peal-domain-publishing/Feeds/Template";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { PostAnswers } from "./Answering.ts";
import { answer, atSurface, decodeWith, idempotency, workspaceOf } from "./Domain.ts";
import { shelfOf } from "./Shelf.ts";

// Automated feeds (`/api/v1/feeds`): calls the publishing model's feed
// commands, preview query, `FeedCard`, `FeedItems`, and `Shelf` in process.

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

const feedDetailsOf = (payload: {
  readonly mode: typeof FeedModeInputSchema.Type;
  readonly socialAccounts: ReadonlyArray<typeof FeedSocialAccountSchema.Type>;
  readonly template?: string;
}) =>
  decodeWith(Schema.Struct(FeedDetails))({
    mode:
      payload.mode.type === "draft"
        ? { _tag: "Draft" }
        : { _tag: "Queue", queueId: payload.mode.queueId ?? null },
    socialAccounts: payload.socialAccounts.map((each) => ({
      socialAccountId: each.socialAccountId,
      ...(each.options === undefined ? {} : { options: each.options }),
    })),
    template: payload.template ?? defaultTemplate,
  });

const feedStatusOf = (status: Following["status"]): "active" | "paused" | "stopped" => {
  if (status._tag === "Active") return "active";
  if (status._tag === "Paused") return "paused";
  return "stopped";
};

const feedFrom = (id: string, state: Following) => ({
  id,
  address: state.address,
  title: state.title,
  mode:
    state.mode._tag === "Draft"
      ? ({ type: "draft" } as const)
      : ({ type: "queue", queueId: state.mode.queueId } as const),
  socialAccounts: state.socialAccounts.map((each) => ({
    socialAccountId: each.socialAccountId,
    ...(each.options === undefined ? {} : { options: { ...each.options } }),
  })),
  template: state.template,
  status: feedStatusOf(state.status),
  stopReason: state.status._tag === "Stopped" ? state.status.reason : null,
  pausedAt: state.status._tag === "Paused" ? state.status.pausedAt : null,
  stoppedAt: state.status._tag === "Stopped" ? state.status.stoppedAt : null,
  since: state.since,
  baseline: state.baseline,
  nextReadAt: state.nextReadAt,
  reads: state.reads,
  failingSince: state.failingSince,
  lastFailure: state.lastFailure,
  madeToday: state.today.made,
});

const readFeed = (feedId: string, headers: Headers.Headers, publishing: PublishingClient) =>
  Effect.gen(function* () {
    const parsed = Schema.decodeOption(FeedId)(feedId);
    if (parsed._tag === "None") return yield* FeedNotFound.make({ feedId });
    const state = yield* publishing.FeedCard.get(parsed.value, {
      headers: atSurface("api", headers),
    }).pipe(answer({ FeedNotFound }));
    if (state === null || state._tag !== "Following") {
      return yield* FeedNotFound.make({ feedId });
    }

    return feedFrom(parsed.value, state);
  });

export const FeedsGroupLive = HttpApiBuilder.group(
  PublicApi,
  "feeds",
  Effect.fn(function* (handlers) {
    const publishing = yield* PublishingApi.Client;
    const answers = yield* PostAnswers;

    return handlers
      .handle(
        "list",
        Effect.fn(function* ({ headers, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const shelf = yield* shelfOf(workspaceId, request.headers);
          const ids = shelf === null ? [] : shelf.feed;
          const cards = yield* Effect.forEach(
            ids,
            (id) =>
              readFeed(id, request.headers, publishing).pipe(
                Effect.map((feed) => [feed]),
                Effect.catchTag("FeedNotFound", () => Effect.succeed([])),
              ),
            { concurrency: 8 },
          );

          return { items: cards.flat() };
        }),
      )
      .handle(
        "create",
        Effect.fn(function* ({ headers, payload, request }) {
          const { workspaceId, idOf, options } = yield* prepare(
            request.headers,
            headers,
            "feeds.create",
            payload,
          );
          const rawFeedId = yield* idOf("feed");
          const feedId = FeedId.make(rawFeedId);
          const address = yield* decodeWith(FeedAddress, ["body", "address"])(payload.address);
          const details = yield* feedDetailsOf(payload);
          yield* publishing.CreateFeed({ feedId, workspaceId, address, ...details }, options).pipe(
            answer({
              FeedExists: () => IdempotencyKeyReused.make({}),
              FeedAddressRefused,
              FeedTemplateInvalid,
              TooManyFeeds,
              FeedReadsLimited,
            }),
          );
          return yield* readFeed(feedId, request.headers, answers).pipe(
            Effect.catchTag("FeedNotFound", Effect.die),
          );
        }),
      )
      .handle(
        "preview",
        Effect.fn(function* ({ headers, payload, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const address = yield* decodeWith(FeedAddress, ["body", "address"])(payload.address);
          const preview = yield* publishing
            .PreviewFeed(
              { address, template: payload.template ?? null },
              { headers: atSurface("api", request.headers) },
            )
            .pipe(answer({ FeedAddressRefused, FeedTemplateInvalid }));

          return preview._tag === "Failed"
            ? { status: "failed" as const, failure: preview.failure }
            : {
                status: "read" as const,
                title: preview.title,
                items: preview.items.map((item) => ({
                  title: item.title,
                  link: item.link,
                  publishedAt: item.publishedAt,
                  text: item.text,
                })),
              };
        }),
      )
      .handle(
        "get",
        Effect.fn(function* ({ headers, params, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          return yield* readFeed(params.feedId, request.headers, publishing);
        }),
      )
      .handle(
        "update",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const { options } = yield* prepare(
            request.headers,
            headers,
            "feeds.update",
            payload,
            params.feedId,
          );
          const parsed = Schema.decodeOption(FeedId)(params.feedId);
          if (parsed._tag === "None") return yield* FeedNotFound.make({ feedId: params.feedId });
          const details = yield* feedDetailsOf(payload);
          yield* publishing
            .ChangeFeed({ feedId: parsed.value, ...details }, options)
            .pipe(answer({ FeedNotFound, FeedTemplateInvalid }));
          return yield* readFeed(parsed.value, request.headers, answers);
        }),
      )
      .handle(
        "move",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const { workspaceId, options } = yield* prepare(
            request.headers,
            headers,
            "feeds.move",
            payload,
            params.feedId,
          );
          const parsed = Schema.decodeOption(FeedId)(params.feedId);
          if (parsed._tag === "None") return yield* FeedNotFound.make({ feedId: params.feedId });
          const address = yield* decodeWith(FeedAddress, ["body", "address"])(payload.address);
          yield* publishing
            .MoveFeed({ feedId: parsed.value, workspaceId, address }, options)
            .pipe(answer({ FeedNotFound, FeedAddressRefused, FeedReadsLimited }));
          return yield* readFeed(parsed.value, request.headers, answers);
        }),
      )
      .handle(
        "pause",
        Effect.fn(function* ({ headers, params, request }) {
          const { options } = yield* prepare(
            request.headers,
            headers,
            "feeds.pause",
            null,
            params.feedId,
          );
          const parsed = Schema.decodeOption(FeedId)(params.feedId);
          if (parsed._tag === "None") return yield* FeedNotFound.make({ feedId: params.feedId });
          yield* publishing
            .PauseFeed({ feedId: parsed.value }, options)
            .pipe(answer({ FeedNotFound }));
          return yield* readFeed(parsed.value, request.headers, answers);
        }),
      )
      .handle(
        "resume",
        Effect.fn(function* ({ headers, params, request }) {
          const { workspaceId, options } = yield* prepare(
            request.headers,
            headers,
            "feeds.resume",
            null,
            params.feedId,
          );
          const parsed = Schema.decodeOption(FeedId)(params.feedId);
          if (parsed._tag === "None") return yield* FeedNotFound.make({ feedId: params.feedId });
          yield* publishing
            .ResumeFeed({ feedId: parsed.value, workspaceId }, options)
            .pipe(answer({ FeedNotFound, FeedReadsLimited }));
          return yield* readFeed(parsed.value, request.headers, answers);
        }),
      )
      .handle(
        "delete",
        Effect.fn(function* ({ headers, params, request }) {
          const { options } = yield* prepare(
            request.headers,
            headers,
            "feeds.delete",
            null,
            params.feedId,
          );
          const parsed = Schema.decodeOption(FeedId)(params.feedId);
          if (parsed._tag === "None") return yield* FeedNotFound.make({ feedId: params.feedId });
          yield* publishing
            .RemoveFeed({ feedId: parsed.value }, options)
            .pipe(answer({ FeedNotFound }));
        }),
      )
      .handle(
        "items",
        Effect.fn(function* ({ headers, params, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const parsed = Schema.decodeOption(FeedId)(params.feedId);
          if (parsed._tag === "None") return yield* FeedNotFound.make({ feedId: params.feedId });
          const state = yield* publishing.FeedItems.get(parsed.value, {
            headers: atSurface("api", request.headers),
          }).pipe(answer({ FeedNotFound }));
          if (state === null || state.workspaceId === null) {
            return yield* FeedNotFound.make({ feedId: params.feedId });
          }

          return {
            items: state.items.map((item) => ({
              digest: item.digest,
              title: item.title,
              link: item.link,
              publishedAt: item.publishedAt,
              outcome: item.outcome,
              reason: item.reason,
              postId: item.postId,
            })),
          };
        }),
      );
  }),
);
