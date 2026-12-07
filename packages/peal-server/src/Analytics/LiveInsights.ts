import * as Clock from "effect/Clock";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { PostNotFound, RateLimited, SocialAccountNotFound } from "peal-contract/Errors";
import { PlatformUnreachable, SocialAccountCannotPost } from "peal-contract/LookupsGroup";
import type { Platform } from "peal-domain-analytics/Platform";
import type { Range } from "peal-domain-analytics/Range";
import { Snapshots } from "peal-domain-analytics/Snapshots";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { PlatformCalls } from "../Platforms/Calls.ts";
import { TokenRefused } from "../Platforms/Refusal/TokenRefused.ts";
import { RateWindows, windowOf } from "../Public/RateLimit.ts";
import type { ReadCall } from "./MetricsAdapters.ts";

/** Maximum live deep-insight calls allowed per social account per UTC minute. */
export const liveInsightRequestsPerMinute = 10;

/** Normalized error produced by a live platform deep-insight reader before gate mapping. */
export type LiveReadError =
  | TokenRefused
  | { readonly _tag: "LiveRateLimited"; readonly retryAfterSeconds?: number }
  | { readonly _tag: "LiveAuthOrScope" }
  | { readonly _tag: "LiveNotFound" }
  | { readonly _tag: "LiveUnavailable" };

export type LiveInsightError =
  | SocialAccountNotFound
  | RateLimited
  | SocialAccountCannotPost
  | PlatformUnreachable;

/**
 * Guards every explicit live platform insight call with:
 * 1. Per-account rate limiting via `RateWindows` (`liveInsightRequestsPerMinute`/min).
 * 2. `SocialAccountGate` via `PlatformCalls.withToken` (workspace + platform verification,
 *    serialization with publishing/inbox/renewals, automatic token renewal on `TokenRefused`).
 */
const makeLiveInsightGuard = Effect.gen(function* () {
  const calls = yield* PlatformCalls;
  const rateWindows = yield* RateWindows;
  const context = yield* Effect.context<never>();

  return <A, Extra = never>(request: {
    readonly workspaceId: WorkspaceId;
    readonly socialAccountId: SocialAccountId;
    readonly expectedPlatform: Platform;
    readonly mapNotFound?: () => Extra;
    readonly run: (call: ReadCall) => Effect.Effect<A, LiveReadError>;
  }): Effect.Effect<A, LiveInsightError | Extra> =>
    Effect.gen(function* () {
      const nowMillis = yield* Clock.currentTimeMillis;
      const window = windowOf(nowMillis);
      const count = yield* rateWindows.take(
        `analytics:live-insight:${request.socialAccountId}`,
        window,
      );
      if (count > liveInsightRequestsPerMinute) {
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil((window.getTime() + 60_000 - nowMillis) / 1000),
        );
        return yield* RateLimited.make({
          limit: liveInsightRequestsPerMinute,
          retryAfterSeconds,
        });
      }

      return yield* calls
        .withToken(
          request.socialAccountId,
          (
            grant,
            access,
          ): Effect.Effect<A, LiveReadError | { readonly _tag: "AccountMismatch" }> => {
            if (
              access.workspaceId !== request.workspaceId ||
              access.platform !== request.expectedPlatform
            ) {
              return Effect.fail({ _tag: "AccountMismatch" as const });
            }
            return request.run({
              socialAccountId: request.socialAccountId,
              secret: grant.secret,
              scopes: access.scopes,
            });
          },
          (error) => Schema.is(TokenRefused)(error),
        )
        .pipe(
          Effect.catchTags({
            AccountMismatch: () =>
              Effect.fail(SocialAccountNotFound.make({ socialAccountId: request.socialAccountId })),
            Unusable: ({ reason }) =>
              Effect.fail(
                reason === "disconnected"
                  ? SocialAccountNotFound.make({ socialAccountId: request.socialAccountId })
                  : SocialAccountCannotPost.make({}),
              ),
            TokenRefused: () => Effect.fail(SocialAccountCannotPost.make({})),
            LiveAuthOrScope: () => Effect.fail(SocialAccountCannotPost.make({})),
            LiveRateLimited: ({ retryAfterSeconds }) =>
              Effect.fail(
                RateLimited.make(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
              ),
            LiveNotFound: () =>
              Effect.fail(
                request.mapNotFound === undefined
                  ? PlatformUnreachable.make({})
                  : request.mapNotFound(),
              ),
            LiveUnavailable: () => Effect.fail(PlatformUnreachable.make({})),
            NotTaken: () => Effect.fail(PlatformUnreachable.make({})),
            Lost: () => Effect.fail(PlatformUnreachable.make({})),
            Unavailable: () => Effect.fail(PlatformUnreachable.make({})),
          }),
        );
    }).pipe(Effect.provide(context));
});

/**
 * Shared live-insight helpers for platform deep-insight services:
 * - `forPlatform`: creates concise guarded method builders pinned to one platform.
 * - `resolveNativePostId`: maps a tracked Peal `PostTargetId` to its native platform post id.
 */
const makeLiveInsightsContext = Effect.gen(function* () {
  const guard = yield* makeLiveInsightGuard;
  const snapshots = yield* Snapshots;
  const context = yield* Effect.context<never>();

  const resolveNativePostId = (workspaceId: WorkspaceId, postId: string) =>
    snapshots.post(workspaceId, PostTargetId.make(postId)).pipe(
      Effect.map(
        Option.match({
          onNone: () => postId,
          onSome: (history) => history.platformPostId,
        }),
      ),
      Effect.provide(context),
    );

  const forPlatform = (expectedPlatform: Platform) => {
    const run = <A, Extra = never>(request: {
      readonly workspaceId: WorkspaceId;
      readonly socialAccountId: SocialAccountId;
      readonly mapNotFound?: () => Extra;
      readonly run: (call: ReadCall) => Effect.Effect<A, LiveReadError>;
    }): Effect.Effect<A, LiveInsightError | Extra> => guard({ ...request, expectedPlatform });

    const call =
      <
        Req extends {
          readonly workspaceId: WorkspaceId;
          readonly socialAccountId: SocialAccountId;
        },
        A,
      >(
        fn: (readCall: ReadCall, req: Req) => Effect.Effect<A, LiveReadError>,
      ) =>
      (req: Req): Effect.Effect<A, LiveInsightError> =>
        run({
          workspaceId: req.workspaceId,
          socialAccountId: req.socialAccountId,
          run: (readCall) => fn(readCall, req),
        });

    const withRange = <A>(
      fn: (readCall: ReadCall, range: Range) => Effect.Effect<A, LiveReadError>,
    ) =>
      call<
        {
          readonly workspaceId: WorkspaceId;
          readonly socialAccountId: SocialAccountId;
          readonly range: Range;
        },
        A
      >((readCall, { range }) => fn(readCall, range));

    const withoutArgs = <A>(fn: (readCall: ReadCall) => Effect.Effect<A, LiveReadError>) =>
      call<{ readonly workspaceId: WorkspaceId; readonly socialAccountId: SocialAccountId }, A>(
        (readCall) => fn(readCall),
      );

    const optional = <Reader, Req, A, E>(
      reader: Reader | null,
      make: (r: Reader) => (req: Req) => Effect.Effect<A, E>,
    ): ((req: Req) => Effect.Effect<A, E | PlatformUnreachable>) =>
      reader === null ? () => Effect.fail(PlatformUnreachable.make({})) : make(reader);

    const optionalWithRange = <Reader, A>(
      reader: Reader | null,
      fn: (r: Reader, readCall: ReadCall, range: Range) => Effect.Effect<A, LiveReadError>,
    ) => optional(reader, (r) => withRange((readCall, range) => fn(r, readCall, range)));

    const optionalWithoutArgs = <Reader, A>(
      reader: Reader | null,
      fn: (r: Reader, readCall: ReadCall) => Effect.Effect<A, LiveReadError>,
    ) => optional(reader, (r) => withoutArgs((readCall) => fn(r, readCall)));

    const withPostId =
      <A extends object>(
        fn: (readCall: ReadCall, platformPostId: string) => Effect.Effect<A, LiveReadError>,
      ) =>
      ({
        workspaceId,
        socialAccountId,
        postId,
      }: {
        readonly workspaceId: WorkspaceId;
        readonly socialAccountId: SocialAccountId;
        readonly postId: string;
      }): Effect.Effect<A & { readonly platformPostId: string }, LiveInsightError | PostNotFound> =>
        Effect.gen(function* () {
          const platformPostId = yield* resolveNativePostId(workspaceId, postId);
          const data = yield* run({
            workspaceId,
            socialAccountId,
            mapNotFound: () => PostNotFound.make({ postId }),
            run: (readCall) => fn(readCall, platformPostId),
          });
          return { platformPostId, ...data };
        });

    const optionalWithPostId = <Reader, A extends object>(
      reader: Reader | null,
      fn: (
        r: Reader,
        readCall: ReadCall,
        platformPostId: string,
      ) => Effect.Effect<A, LiveReadError>,
    ) =>
      optional(reader, (r) =>
        withPostId((readCall, platformPostId) => fn(r, readCall, platformPostId)),
      );

    return {
      run,
      call,
      withRange,
      withoutArgs,
      optionalWithRange,
      optionalWithoutArgs,
      withPostId,
      optionalWithPostId,
    };
  };

  return { forPlatform, resolveNativePostId };
});

/** Builds a live deep-insights service Layer wired to `makeLiveInsightsContext`. */
export const liveInsightsLayer = <Id, S>(
  service: Context.Service<Id, S>,
  build: (context: Effect.Success<typeof makeLiveInsightsContext>) => S,
) =>
  Layer.effect(
    service,
    Effect.map(makeLiveInsightsContext, (context) => service.of(build(context))),
  );
