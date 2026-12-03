import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { RateLimited, SocialAccountNotFound } from "peal-contract/Errors";
import { PlatformUnreachable, SocialAccountCannotPost } from "peal-contract/LookupsGroup";
import type { Platform } from "peal-domain-analytics/Platform";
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
export const makeLiveInsightGuard = Effect.gen(function* () {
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
