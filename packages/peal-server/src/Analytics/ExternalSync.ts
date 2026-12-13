import type * as Domain from "@alchemy.run/domain";
import * as Cluster from "@alchemy.run/effect-cluster";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { RateLimited, SocialAccountNotFound } from "peal-contract/Errors";
import { Announcements } from "peal-domain-analytics/Announcements";
import { InternalApi as AnalyticsInternalApi } from "peal-domain-analytics/InternalApi.api";
import type { Platform } from "peal-domain-analytics/Platform";
import { Unreadable } from "peal-domain-analytics/Reader.external";
import { windowEnd } from "peal-domain-analytics/Schedule";
import { isExpired, Snapshots } from "peal-domain-analytics/Snapshots";
import { calendarDayOf } from "peal-domain-shared/CalendarDay";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import * as Hashes from "../Hashes.ts";
import { PlatformCalls } from "../Platforms/Calls.ts";
import { TokenRefused } from "../Platforms/Refusal/TokenRefused.ts";
import { RateWindows, windowOf } from "../Public/RateLimit.ts";
import { MetricsAdapters } from "./MetricsAdapters.ts";
import { makeXUsage } from "./UsageLive.ts";

/** Live manual external-post syncs allowed per social account per UTC minute. */
export const externalSyncLimitPerMinute = 1;

/** Default number of recent platform posts fetched per account during an external sync. */
export const defaultExternalSyncMaxPosts = 50;

/** Maximum number of recent platform posts fetched per account during an external sync. */
export const maxExternalSyncMaxPosts = 100;

/** Maximum accounts synced in a single manual workspace-wide sync request. */
export const maxAccountsPerManualSync = 25;

/** Scheduled external-post sync: every 6 hours at :23 UTC, off the hour other jobs take. */
export const externalSyncSchedule = "23 */6 * * *";

/** Deterministic target id for an external post discovered on a connected social account. */
export const externalTargetId = (
  socialAccountId: SocialAccountId,
  platformPostId: string,
): Effect.Effect<PostTargetId> =>
  Hashes.sha256Hex(`${socialAccountId}\u0000${platformPostId}`).pipe(
    Effect.map((hex) => PostTargetId.make(`ext_${hex.slice(0, 24)}`)),
  );

export type ExternalSyncStatus =
  | "synced"
  | "unsupported"
  | "paused"
  | "rateLimited"
  | "quotaBlocked"
  | "unavailable";

export interface ExternalSyncAccountOutcome {
  readonly socialAccountId: SocialAccountId;
  readonly platform: Platform;
  readonly status: ExternalSyncStatus;
  readonly imported: number;
  readonly updated: number;
  readonly skippedExisting: number;
  readonly skippedExpired: number;
}

export interface ExternalSyncTotals {
  readonly imported: number;
  readonly updated: number;
  readonly skippedExisting: number;
  readonly skippedExpired: number;
}

export interface ExternalSyncOutcome {
  readonly accounts: ReadonlyArray<ExternalSyncAccountOutcome>;
  readonly totals: ExternalSyncTotals;
}

export interface SyncWorkspaceRequest {
  readonly workspaceId: WorkspaceId;
  readonly socialAccountId?: SocialAccountId;
  readonly maxPosts?: number;
  readonly respectRateLimit: boolean;
}

/**
 * Syncs posts published outside Peal from connected accounts into analytics'
 * `Snapshots` store. Every platform call runs through `SocialAccountGate`
 * (`PlatformCalls.withToken`), metered X reads pass through `Usage`, and manual
 * API triggers enforce a per-account rate limit via `RateWindows`.
 */
export class ExternalSync extends Context.Service<
  ExternalSync,
  {
    readonly syncWorkspace: (
      request: SyncWorkspaceRequest,
    ) => Effect.Effect<ExternalSyncOutcome, SocialAccountNotFound | RateLimited>;
    readonly syncAll: (now: DateTime.Utc) => Effect.Effect<{
      readonly accounts: number;
      readonly imported: number;
      readonly updated: number;
    }>;
  }
>()("Peal/Analytics/ExternalSync") {}

const zeroCounts = {
  imported: 0,
  updated: 0,
  skippedExisting: 0,
  skippedExpired: 0,
} as const;

export const ExternalSyncLive = Layer.effect(
  ExternalSync,
  Effect.gen(function* () {
    const snapshots = yield* Snapshots;
    const adapters = yield* MetricsAdapters;
    const calls = yield* PlatformCalls;
    const analyticsInternal = yield* AnalyticsInternalApi.Client;
    const usage = yield* makeXUsage;
    const rateWindows = yield* RateWindows;
    const announcements = yield* Effect.serviceOption(Announcements);
    const context = yield* Effect.context<Domain.Api.ClientKey<"analytics-internal">>();

    const announcePost = (
      workspaceId: WorkspaceId,
      socialAccountId: SocialAccountId,
      platform: Platform,
      targetId: PostTargetId,
      syncedAt: DateTime.Utc,
    ) =>
      Option.isSome(announcements)
        ? announcements.value.synced({
            eventId: `analytics-synced:post:${targetId}:${DateTime.toEpochMillis(syncedAt)}`,
            workspaceId,
            kind: "post",
            socialAccountId,
            platform,
            targetId,
            syncedAt,
          })
        : Effect.void;

    const syncOne = (
      account: {
        readonly socialAccountId: SocialAccountId;
        readonly workspaceId: WorkspaceId;
        readonly platform: Platform;
      },
      options: {
        readonly now: DateTime.Utc;
        readonly maxPosts: number;
        readonly respectRateLimit: boolean;
      },
    ): Effect.Effect<
      | { readonly _tag: "Done"; readonly outcome: ExternalSyncAccountOutcome }
      | {
          readonly _tag: "RateLimited";
          readonly outcome: ExternalSyncAccountOutcome;
          readonly retryAfterSeconds: number;
        }
    > =>
      Effect.gen(function* () {
        const adapter = adapters.of(account.platform);
        const listPosts = adapter?.listPosts;
        if (listPosts === undefined) {
          return {
            _tag: "Done" as const,
            outcome: {
              socialAccountId: account.socialAccountId,
              platform: account.platform,
              status: "unsupported" as const,
              ...zeroCounts,
            },
          };
        }

        if (options.respectRateLimit) {
          const nowMillis = yield* Clock.currentTimeMillis;
          const window = windowOf(nowMillis);
          const count = yield* rateWindows.take(
            `analytics:sync-external:${account.socialAccountId}`,
            window,
          );
          if (count > externalSyncLimitPerMinute) {
            const retryAfterSeconds = Math.max(
              1,
              Math.ceil((window.getTime() + 60_000 - nowMillis) / 1000),
            );
            return {
              _tag: "RateLimited" as const,
              retryAfterSeconds,
              outcome: {
                socialAccountId: account.socialAccountId,
                platform: account.platform,
                status: "rateLimited" as const,
                ...zeroCounts,
              },
            };
          }
        }

        const claimKey =
          account.platform === "x"
            ? `ext:${account.socialAccountId}@${calendarDayOf(options.now)}`
            : null;
        let freshClaim = false;
        if (claimKey !== null) {
          const claimed = yield* usage
            .claim({
              claim: claimKey,
              workspaceId: account.workspaceId,
            })
            .pipe(
              Effect.map((result) => ({ _tag: "Claimed" as const, fresh: result.fresh })),
              Effect.catchTags({
                ReadsOff: () => Effect.succeed({ _tag: "Blocked" as const }),
                NoRoom: () => Effect.succeed({ _tag: "Blocked" as const }),
              }),
            );
          if (claimed._tag === "Blocked") {
            return {
              _tag: "Done" as const,
              outcome: {
                socialAccountId: account.socialAccountId,
                platform: account.platform,
                status: "quotaBlocked" as const,
                ...zeroCounts,
              },
            };
          }
          freshClaim = claimed.fresh;
        }

        const fetched = yield* calls
          .withToken(
            account.socialAccountId,
            (grant, access) => {
              if (access.workspaceId !== account.workspaceId) {
                return Effect.fail(Unreadable.make({ reason: "disconnected" }));
              }
              return listPosts({
                socialAccountId: account.socialAccountId,
                secret: grant.secret,
                scopes: access.scopes,
                limit: options.maxPosts,
              });
            },
            (error) => Schema.is(TokenRefused)(error),
          )
          .pipe(
            Effect.map((posts) => ({ _tag: "Ok" as const, posts })),
            Effect.catchTags({
              Unusable: () => Effect.succeed({ _tag: "Paused" as const }),
              Unreadable: () => Effect.succeed({ _tag: "Paused" as const }),
              TokenRefused: () => Effect.succeed({ _tag: "Paused" as const }),
              NotTaken: () => Effect.succeed({ _tag: "Unavailable" as const }),
              Lost: () => Effect.succeed({ _tag: "Unavailable" as const }),
              Unavailable: () => Effect.succeed({ _tag: "Unavailable" as const }),
              PutOff: () => Effect.succeed({ _tag: "Unavailable" as const }),
            }),
          );

        if (fetched._tag !== "Ok") {
          if (claimKey !== null && freshClaim) {
            yield* usage.giveBack({ claim: claimKey, workspaceId: account.workspaceId });
          }
          return {
            _tag: "Done" as const,
            outcome: {
              socialAccountId: account.socialAccountId,
              platform: account.platform,
              status: fetched._tag === "Paused" ? ("paused" as const) : ("unavailable" as const),
              ...zeroCounts,
            },
          };
        }

        let imported = 0;
        let updated = 0;
        let skippedExisting = 0;
        let skippedExpired = 0;

        for (const post of fetched.posts) {
          if (isExpired(account.platform, post.publishedAt, options.now)) {
            skippedExpired += 1;
            continue;
          }
          const existing = yield* snapshots.findByPlatformPost(
            account.socialAccountId,
            post.platformPostId,
          );
          if (Option.isSome(existing)) {
            if (existing.value.source === "external" && post.metrics !== null) {
              yield* snapshots.savePost(existing.value.targetId, options.now, post.metrics);
              yield* announcePost(
                account.workspaceId,
                account.socialAccountId,
                account.platform,
                existing.value.targetId,
                options.now,
              );
              updated += 1;
            } else {
              skippedExisting += 1;
            }
            continue;
          }

          const targetId = yield* externalTargetId(account.socialAccountId, post.platformPostId);
          const row = {
            targetId,
            postId: null,
            workspaceId: account.workspaceId,
            socialAccountId: account.socialAccountId,
            platform: account.platform,
            platformPostId: post.platformPostId,
            permalink: post.permalink,
            publishedAt: post.publishedAt,
            source: "external" as const,
          };

          if (DateTime.isLessThan(options.now, windowEnd(post.publishedAt))) {
            yield* analyticsInternal
              .TrackPost(row, { commandId: `track-ext:${targetId}` })
              .pipe(Effect.orDie);
            // Make the row and inline metrics readable immediately without waiting for the first refresh tick.
            yield* snapshots.putPost(row);
            if (post.metrics !== null) {
              yield* snapshots.savePost(targetId, options.now, post.metrics);
              yield* announcePost(
                account.workspaceId,
                account.socialAccountId,
                account.platform,
                targetId,
                options.now,
              );
            }
          } else {
            yield* snapshots.putPost(row);
            yield* snapshots.untrackPost(targetId, "window");
            yield* snapshots.releasePost(targetId);
            if (post.metrics !== null) {
              yield* snapshots.savePost(targetId, options.now, post.metrics);
              yield* announcePost(
                account.workspaceId,
                account.socialAccountId,
                account.platform,
                targetId,
                options.now,
              );
            }
          }
          imported += 1;
        }

        return {
          _tag: "Done" as const,
          outcome: {
            socialAccountId: account.socialAccountId,
            platform: account.platform,
            status: "synced" as const,
            imported,
            updated,
            skippedExisting,
            skippedExpired,
          },
        };
      }).pipe(Effect.provide(context));

    const summarize = (
      accounts: ReadonlyArray<ExternalSyncAccountOutcome>,
    ): ExternalSyncOutcome => ({
      accounts,
      totals: accounts.reduce(
        (acc, item) => ({
          imported: acc.imported + item.imported,
          updated: acc.updated + item.updated,
          skippedExisting: acc.skippedExisting + item.skippedExisting,
          skippedExpired: acc.skippedExpired + item.skippedExpired,
        }),
        { imported: 0, updated: 0, skippedExisting: 0, skippedExpired: 0 },
      ),
    });

    return ExternalSync.of({
      syncWorkspace: (request) =>
        Effect.gen(function* () {
          const now = yield* DateTime.now;
          const maxPosts = Math.min(
            Math.max(1, request.maxPosts ?? defaultExternalSyncMaxPosts),
            maxExternalSyncMaxPosts,
          );
          const active = yield* snapshots.activeSocialAccounts(request.workspaceId);
          const targets =
            request.socialAccountId === undefined
              ? active.slice(0, maxAccountsPerManualSync)
              : active.filter((account) => account.socialAccountId === request.socialAccountId);

          if (request.socialAccountId !== undefined && targets.length === 0) {
            return yield* SocialAccountNotFound.make({
              socialAccountId: request.socialAccountId,
            });
          }

          const results = yield* Effect.forEach(
            targets,
            (account) =>
              syncOne(account, {
                now,
                maxPosts,
                respectRateLimit: request.respectRateLimit,
              }),
            { concurrency: 1 },
          );

          if (results.length > 0 && results.every((entry) => entry._tag === "RateLimited")) {
            const retryAfterSeconds = Math.max(...results.map((entry) => entry.retryAfterSeconds));
            return yield* RateLimited.make({
              limit: externalSyncLimitPerMinute,
              retryAfterSeconds,
            });
          }

          return summarize(results.map((entry) => entry.outcome));
        }).pipe(Effect.provide(context)),

      syncAll: (now) =>
        Effect.gen(function* () {
          const active = yield* snapshots.activeSocialAccounts();
          let imported = 0;
          let updated = 0;
          for (const account of active) {
            const result = yield* syncOne(account, {
              now,
              maxPosts: defaultExternalSyncMaxPosts,
              respectRateLimit: false,
            });
            imported += result.outcome.imported;
            updated += result.outcome.updated;
          }
          yield* Effect.logInfo("analytics external posts synced").pipe(
            Effect.annotateLogs({ accounts: active.length, imported, updated }),
          );

          return { accounts: active.length, imported, updated };
        }).pipe(Effect.provide(context)),
    });
  }),
);

/**
 * Scheduled external-post sync across the cluster: imports posts published
 * outside Peal for active social accounts every 6 hours.
 */
export class AnalyticsExternalSync extends Cluster.Cron<AnalyticsExternalSync>()(
  "AnalyticsExternalSync",
) {}
