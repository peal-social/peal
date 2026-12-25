import {
  CompactPostMetricSnapshot,
  ForgetOrganicPostMetrics,
  PealApi,
  PostMetricKey,
  PostMetricSnapshot,
  PruneExpiredOrganicPostMetrics,
  PurgePostMetricSnapshot,
  UnlistPurgedPostMetrics,
} from "@peal/domain";
import { WorkspaceId } from "@peal/shared/Ids";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";
import { AuthService } from "../auth/AuthService.ts";
import type { EncryptedOAuthTokenRecord } from "../db/OperationalStore.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import { ANALYTICS_RETENTION_DAYS, SHORT_ANALYTICS_RETENTION_DAYS } from "../db/PlatformStore.ts";
import { listPostgresWorkspaceAnalyticsIds } from "../runtime/PostgresClusterRuntime.ts";
import type { PealWorkerName } from "./WorkerMetrics.ts";
import {
  catchAndWarnWorkerFailure,
  formatTaggedError,
  isolateWorkerItemDefect,
  orElseWarnWorkerFailure,
  warnWorkerFailure,
} from "./WorkerMetrics.ts";

const ANALYTICS_DAY_MS = 24 * 60 * 60 * 1000;
const SHORT_RETENTION_PLATFORMS = new Set(["youtube", "x"]);

const completedTrimRewriteIds = new WeakMap<
  (typeof PostMetricSnapshot)["Service"],
  Map<string, string>
>();

const hasCompletedTrim = (
  snapshots: (typeof PostMetricSnapshot)["Service"],
  metricKey: PostMetricKey,
  rewriteId: string,
): boolean => completedTrimRewriteIds.get(snapshots)?.get(metricKey) === rewriteId;

const rememberCompletedTrim = (
  snapshots: (typeof PostMetricSnapshot)["Service"],
  metricKey: PostMetricKey,
  rewriteId: string,
): void => {
  let map = completedTrimRewriteIds.get(snapshots);
  if (map === undefined) {
    map = new Map<string, string>();
    completedTrimRewriteIds.set(snapshots, map);
  }
  map.set(metricKey, rewriteId);
};

const forgetCompletedTrim = (
  snapshots: (typeof PostMetricSnapshot)["Service"],
  metricKey: PostMetricKey,
): void => {
  completedTrimRewriteIds.get(snapshots)?.delete(metricKey);
};

const decodeWorkspaceIdOption = Schema.decodeOption(WorkspaceId);
const decodePostMetricKeyOption = Schema.decodeOption(PostMetricKey);

export interface DomainOrganicRetentionSummary {
  readonly eventsTrimmed: number;
  readonly forgotten: number;
}

interface OrganicEntryShape {
  readonly platform: string;
  readonly socialAccountId?: string;
  readonly syncedAt?: DateTime.Utc;
}

interface DomainConnectionShape {
  readonly xAnalyticsOptIn: boolean;
}

const parseAccountIdFromMetricKey = (rawMetricKey: string): string | undefined => {
  const separatorIndex = rawMetricKey.indexOf(":");

  return separatorIndex > 0 ? rawMetricKey.slice(0, separatorIndex) : undefined;
};

/**
 * How many posts of one account the analytics views list. A sync reads the latest ones, and the
 * rest only wait for their age limit, so those whose numbers changed longest ago leave first.
 */
export const maxListedPostsPerAccount = 100;

/**
 * Purges a single organic post metric entry from the domain log and `WorkspaceAnalytics`
 * without resetting the stream's monotonic version counter.
 *
 * When `PostMetricSnapshot` is available, `PurgePostMetricSnapshot` (`delete: true`) runs
 * FIRST so that any failure or process crash leaves the entry discoverable in
 * `WorkspaceAnalytics` for retry on the next sweep (never returning `true` when purge fails).
 * `UnlistPurgedPostMetrics` then takes the entry out of the views, and the compaction removes the
 * event that says so, which names the post.
 * When `PostMetricSnapshot` is absent (client-only harnesses), falls back to
 * `ForgetOrganicPostMetrics`.
 */
export const forgetAndPurgeOrganicPostMetric = (input: {
  readonly headers: Headers.Headers;
  readonly maybeSnapshots: Option.Option<(typeof PostMetricSnapshot)["Service"]>;
  readonly metricKey: PostMetricKey;
  readonly peal: (typeof PealApi.Client)["Service"];
  readonly worker: PealWorkerName;
  readonly workspaceId: WorkspaceId;
}): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    if (Option.isSome(input.maybeSnapshots)) {
      const purged = yield* input.maybeSnapshots.value
        .rewrite(input.metricKey, new PurgePostMetricSnapshot())
        .pipe(Effect.result);

      if (Result.isFailure(purged)) {
        const formatted = formatTaggedError(purged.failure);
        yield* warnWorkerFailure({
          entityId: input.metricKey,
          errorTag: formatted.errorTag,
          message: "Failed to purge PostMetricSnapshot history from domain log",
          operation: "purge_post_metric_snapshot",
          reason: formatted.reason,
          worker: input.worker,
          workspaceId: input.workspaceId,
        });

        return false;
      }
    }

    const { metricKey, workspaceId } = input;
    const options = { headers: input.headers };
    const forgot = yield* (
      Option.isSome(input.maybeSnapshots)
        ? input.peal.UnlistPurgedPostMetrics(
            new UnlistPurgedPostMetrics({ metricKey, workspaceId }),
            options,
          )
        : input.peal.ForgetOrganicPostMetrics(
            new ForgetOrganicPostMetrics({ metricKey, workspaceId }),
            options,
          )
    ).pipe(Effect.result);

    if (Result.isFailure(forgot)) {
      const formatted = formatTaggedError(forgot.failure);
      yield* warnWorkerFailure({
        entityId: input.metricKey,
        errorTag: formatted.errorTag,
        message: "Failed to forget organic post metrics in domain aggregate",
        operation: "forget_organic_post_metrics",
        reason: formatted.reason,
        worker: input.worker,
        workspaceId: input.workspaceId,
      });

      return false;
    }

    if (Option.isSome(input.maybeSnapshots)) {
      forgetCompletedTrim(input.maybeSnapshots.value, metricKey);
      yield* input.maybeSnapshots.value.compact(metricKey, CompactPostMetricSnapshot).pipe(
        catchAndWarnWorkerFailure({
          entityId: metricKey,
          message: "Failed to compact a purged PostMetricSnapshot in domain log",
          operation: "compact_post_metric_snapshot",
          worker: input.worker,
          workspaceId,
        }),
      );
    }

    return true;
  }).pipe(
    isolateWorkerItemDefect({
      entityId: input.metricKey,
      fallback: () => false,
      message: "Unexpected defect while purging organic post metrics in domain log",
      operation: "purge_post_metric_snapshot",
      worker: input.worker,
      workspaceId: input.workspaceId,
    }),
  );

/**
 * Trims historical `OrganicPostMetricsRecorded` events older than `cutoffMs` on an active
 * `PostMetricSnapshot` while keeping newer events and current counts intact.
 *
 * When the post's latest `syncedAtMs` is at or after the end of `cutoffMs`'s UTC day
 * (`dayCutoffMs`), trims once per UTC day using `dayCutoffMs` and a day-scoped rewrite ID:
 * aged events are dropped up to 24h early (never late), and the latest event is guaranteed
 * to survive. Otherwise (when `syncedAtMs` is missing or falls inside the cutoff day), falls
 * back to an hourly rewrite ID and exact `cutoffMs` so a listed post's last event is never
 * trimmed while waiting for full expiry.
 */
export const pruneAgedActiveOrganicPostEvents = (input: {
  readonly cutoffMs: number;
  readonly maybeSnapshots: Option.Option<(typeof PostMetricSnapshot)["Service"]>;
  readonly metricKey: PostMetricKey;
  readonly platform: string;
  readonly syncedAtMs?: number | undefined;
  readonly workspaceId: WorkspaceId;
}): Effect.Effect<number> => {
  if (Option.isNone(input.maybeSnapshots)) {
    return Effect.succeed(0);
  }

  const snapshots = input.maybeSnapshots.value;
  const dayStartMs = Math.floor(input.cutoffMs / ANALYTICS_DAY_MS) * ANALYTICS_DAY_MS;
  const dayCutoffMs = dayStartMs + ANALYTICS_DAY_MS;
  const useDailyCutoff = input.syncedAtMs !== undefined && input.syncedAtMs >= dayCutoffMs;
  const effectiveCutoff = DateTime.makeUnsafe(useDailyCutoff ? dayCutoffMs : input.cutoffMs);
  const cutoffIso = DateTime.formatIso(DateTime.makeUnsafe(input.cutoffMs));
  const rewriteId = `prune_aged:${input.platform}:${useDailyCutoff ? cutoffIso.slice(0, 10) : cutoffIso.slice(0, 13)}`;

  if (hasCompletedTrim(snapshots, input.metricKey, rewriteId)) {
    return Effect.succeed(0);
  }

  return snapshots
    .rewrite(input.metricKey, new PruneExpiredOrganicPostMetrics({ cutoff: effectiveCutoff }), {
      rewriteId,
    })
    .pipe(
      Effect.map((receipt) => {
        rememberCompletedTrim(snapshots, input.metricKey, rewriteId);
        return receipt.changed;
      }),
      orElseWarnWorkerFailure({
        entityId: input.metricKey,
        fallback: () => 0,
        message: "Failed to trim aged organic post metric events on active snapshot",
        operation: "prune_aged_organic_post_metrics",
        worker: "scheduled-job-prune",
        workspaceId: input.workspaceId,
      }),
      isolateWorkerItemDefect({
        entityId: input.metricKey,
        fallback: () => 0,
        message: "Unexpected defect while trimming aged organic post metric events",
        operation: "prune_aged_organic_post_metrics",
        worker: "scheduled-job-prune",
        workspaceId: input.workspaceId,
      }),
    );
};

const collectStaleXMetricKeys = (
  organicPosts: Readonly<Record<string, OrganicEntryShape>>,
  accountRefId: string,
  activeMetricKeys: ReadonlySet<string>,
): readonly PostMetricKey[] => {
  const staleKeys: PostMetricKey[] = [];

  for (const [rawKey, entry] of Object.entries(organicPosts)) {
    const accountId = entry.socialAccountId ?? parseAccountIdFromMetricKey(rawKey);
    const isStaleForAccount =
      entry.platform === "x" && accountId === accountRefId && !activeMetricKeys.has(rawKey);
    if (!isStaleForAccount) {
      continue;
    }

    const decodedKey = decodePostMetricKeyOption(rawKey);
    if (Option.isSome(decodedKey)) {
      staleKeys.push(decodedKey.value);
    }
  }

  return staleKeys;
};

/**
 * Removes X organic post metrics from the domain log and `WorkspaceAnalytics` view
 * when a successful X sync no longer returns those posts (e.g., deleted on X or outside
 * the active 25-post window). Mirrors `cleanupStaleXSnapshots` for `peal_analytics_snapshots`.
 */
export const cleanupStaleXDomainMetrics = (input: {
  readonly accountRefId: string;
  readonly headers: Headers.Headers;
  readonly peal: (typeof PealApi.Client)["Service"];
  readonly platform: string;
  readonly platformPostIds: readonly string[];
  readonly workspaceId: WorkspaceId;
}): Effect.Effect<number> => {
  if (input.platform !== "x") {
    return Effect.succeed(0);
  }

  return Effect.gen(function* () {
    const maybeSnapshots = yield* Effect.serviceOption(PostMetricSnapshot);
    const analyticsView = yield* input.peal.WorkspaceAnalytics.get(input.workspaceId, {
      headers: input.headers,
    }).pipe(
      orElseWarnWorkerFailure({
        entityId: input.accountRefId,
        fallback: () => null,
        message: "Failed to read WorkspaceAnalytics during stale X domain cleanup",
        operation: "cleanup_stale_x_domain_metrics",
        worker: "metrics-sync",
        workspaceId: input.workspaceId,
      }),
    );

    if (analyticsView === null) {
      return 0;
    }

    const activeMetricKeys = new Set(
      input.platformPostIds.map((postId) => `${input.accountRefId}:${postId}`),
    );
    const staleKeys = collectStaleXMetricKeys(
      analyticsView.organicPosts,
      input.accountRefId,
      activeMetricKeys,
    );

    let forgottenCount = 0;
    for (const metricKey of staleKeys) {
      const ok = yield* forgetAndPurgeOrganicPostMetric({
        headers: input.headers,
        maybeSnapshots,
        metricKey,
        peal: input.peal,
        worker: "metrics-sync",
        workspaceId: input.workspaceId,
      });
      forgottenCount += ok ? 1 : 0;
    }

    return forgottenCount;
  }).pipe(
    isolateWorkerItemDefect({
      entityId: input.accountRefId,
      fallback: () => 0,
      message: "Unexpected defect during stale X domain metrics cleanup",
      operation: "cleanup_stale_x_domain_metrics",
      worker: "metrics-sync",
      workspaceId: input.workspaceId,
    }),
  );
};

export const discoverRetentionWorkspaces = (
  store: OperationalStore["Service"],
  maybeSql: Option.Option<SqlClient>,
): Effect.Effect<readonly string[]> =>
  Effect.gen(function* () {
    const storeWorkspaces = yield* store.listDistinctWorkspaces.pipe(
      orElseWarnWorkerFailure({
        fallback: () => [] as readonly string[],
        message: "Failed to list workspaces from operational store for domain analytics retention",
        operation: "list_domain_analytics_workspaces",
        worker: "scheduled-job-prune",
      }),
    );

    const domainWorkspaces = Option.isSome(maybeSql)
      ? yield* listPostgresWorkspaceAnalyticsIds(maybeSql.value).pipe(
          orElseWarnWorkerFailure({
            fallback: () => [] as readonly string[],
            message:
              "Failed to list WorkspaceAnalytics workspaces from Postgres for domain retention",
            operation: "list_postgres_analytics_workspaces",
            worker: "scheduled-job-prune",
          }),
        )
      : [];

    const unique = new Set<string>([...storeWorkspaces, ...domainWorkspaces]);
    unique.delete("");

    return Array.from(unique).toSorted();
  });

const resolveOrganicEntryMetadata = (input: {
  readonly entry: OrganicEntryShape;
  readonly maybeSnapshots: Option.Option<(typeof PostMetricSnapshot)["Service"]>;
  readonly metricKey: PostMetricKey;
  readonly rawMetricKey: string;
  readonly workspaceId: WorkspaceId;
}): Effect.Effect<{
  readonly socialAccountId: string | undefined;
  readonly syncedAtMs: number | undefined;
}> =>
  Effect.gen(function* () {
    let socialAccountId = input.entry.socialAccountId;
    let syncedAtMs =
      input.entry.syncedAt !== undefined ? DateTime.toEpochMillis(input.entry.syncedAt) : undefined;

    if (
      (socialAccountId === undefined || syncedAtMs === undefined) &&
      Option.isSome(input.maybeSnapshots)
    ) {
      const aggState = yield* input.maybeSnapshots.value.get(input.metricKey).pipe(
        orElseWarnWorkerFailure({
          entityId: input.metricKey,
          fallback: () => null,
          message: "Failed to read PostMetricSnapshot aggregate during domain retention",
          operation: "read_post_metric_snapshot_for_retention",
          worker: "scheduled-job-prune",
          workspaceId: input.workspaceId,
        }),
      );

      if (aggState?._tag === "Recorded") {
        socialAccountId ??= aggState.socialAccountId;
        syncedAtMs ??= DateTime.toEpochMillis(aggState.syncedAt);
      }
    }

    return {
      socialAccountId: socialAccountId ?? parseAccountIdFromMetricKey(input.rawMetricKey),
      syncedAtMs,
    };
  });

const retentionCutoffForPlatform = (
  platform: string,
  shortCutoffMs: number,
  defaultCutoffMs: number,
): number => (SHORT_RETENTION_PLATFORMS.has(platform) ? shortCutoffMs : defaultCutoffMs);

const shouldForgetOrganicMetric = (input: {
  readonly connections: Readonly<Record<string, DomainConnectionShape>> | null;
  readonly platform: string;
  readonly retentionCutoffMs: number;
  readonly socialAccountId: string | undefined;
  readonly syncedAtMs: number | undefined;
  readonly tokensByAccountId: ReadonlyMap<string, EncryptedOAuthTokenRecord>;
}): boolean => {
  if (input.socialAccountId === undefined) {
    return true;
  }

  const token = input.tokensByAccountId.get(input.socialAccountId);
  const domainConn =
    input.connections !== null ? input.connections[input.socialAccountId] : undefined;

  if (token === undefined || (input.connections !== null && domainConn === undefined)) {
    return true;
  }

  if (
    input.platform === "x" &&
    (!token.xAnalyticsOptIn || (domainConn !== undefined && !domainConn.xAnalyticsOptIn))
  ) {
    return true;
  }

  return input.syncedAtMs !== undefined && input.syncedAtMs < input.retentionCutoffMs;
};

/** The posts past the number one account can have in the lists, the ones that changed last kept. */
const metricKeysOverLimit = (
  entries: readonly (readonly [string, OrganicEntryShape])[],
): ReadonlySet<string> => {
  const byAccount = Map.groupBy(
    entries,
    ([metricKey, entry]) => entry.socialAccountId ?? parseAccountIdFromMetricKey(metricKey),
  );
  const syncedAtMs = ([, { syncedAt }]: readonly [string, OrganicEntryShape]): number =>
    syncedAt === undefined ? 0 : DateTime.toEpochMillis(syncedAt);

  return new Set(
    [...byAccount.values()].flatMap((posts) =>
      posts
        .toSorted((left, right) => syncedAtMs(right) - syncedAtMs(left))
        .slice(maxListedPostsPerAccount)
        .map(([metricKey]) => metricKey),
    ),
  );
};

const loadWorkspaceRetentionContext = (input: {
  readonly headers: Headers.Headers;
  readonly peal: (typeof PealApi.Client)["Service"];
  readonly store: OperationalStore["Service"];
  readonly workspaceId: WorkspaceId;
}) =>
  Effect.gen(function* () {
    const analyticsView = yield* input.peal.WorkspaceAnalytics.get(input.workspaceId, {
      headers: input.headers,
    }).pipe(
      orElseWarnWorkerFailure({
        fallback: () => null,
        message: "Failed to read WorkspaceAnalytics during domain organic metrics retention",
        operation: "read_workspace_analytics_for_retention",
        worker: "scheduled-job-prune",
        workspaceId: input.workspaceId,
      }),
    );

    const entries = analyticsView !== null ? Object.entries(analyticsView.organicPosts) : [];
    if (entries.length === 0) {
      return null;
    }

    // Abort this workspace if token lookup fails so a transient DB error never
    // mistakes active accounts for disconnected ones.
    const tokensResult = yield* input.store
      .listWorkspaceTokens(input.workspaceId, "social")
      .pipe(Effect.result);
    if (Result.isFailure(tokensResult)) {
      const formatted = formatTaggedError(tokensResult.failure);
      yield* warnWorkerFailure({
        errorTag: formatted.errorTag,
        message: "Failed to list workspace social tokens during domain organic metrics retention",
        operation: "list_tokens_for_domain_retention",
        reason: formatted.reason,
        worker: "scheduled-job-prune",
        workspaceId: input.workspaceId,
      });

      return null;
    }

    const connectionsView = yield* input.peal.WorkspaceConnections.get(input.workspaceId, {
      headers: input.headers,
    }).pipe(
      orElseWarnWorkerFailure({
        fallback: () => null,
        message: "Failed to read WorkspaceConnections during domain organic metrics retention",
        operation: "read_workspace_connections_for_retention",
        worker: "scheduled-job-prune",
        workspaceId: input.workspaceId,
      }),
    );

    return {
      connections: connectionsView !== null ? connectionsView.connections : null,
      entries,
      tokensByAccountId: new Map(
        tokensResult.success.map((token) => [token.accountRefId, token] as const),
      ),
    };
  });

const EMPTY_RETENTION_SUMMARY: DomainOrganicRetentionSummary = {
  eventsTrimmed: 0,
  forgotten: 0,
};

const pruneWorkspaceDomainOrganicMetrics = (input: {
  readonly defaultCutoffMs: number;
  readonly headers: Headers.Headers;
  readonly maybeSnapshots: Option.Option<(typeof PostMetricSnapshot)["Service"]>;
  readonly peal: (typeof PealApi.Client)["Service"];
  readonly rawWorkspaceId: string;
  readonly shortCutoffMs: number;
  readonly store: OperationalStore["Service"];
}): Effect.Effect<DomainOrganicRetentionSummary> =>
  Effect.gen(function* () {
    const decodedWs = decodeWorkspaceIdOption(input.rawWorkspaceId);
    if (Option.isNone(decodedWs)) {
      return EMPTY_RETENTION_SUMMARY;
    }

    const workspaceId = decodedWs.value;
    const context = yield* loadWorkspaceRetentionContext({
      headers: input.headers,
      peal: input.peal,
      store: input.store,
      workspaceId,
    });
    if (context === null) {
      return EMPTY_RETENTION_SUMMARY;
    }

    let forgotten = 0;
    let eventsTrimmed = 0;
    const overLimit = metricKeysOverLimit(context.entries);

    for (const [rawMetricKey, entry] of context.entries) {
      const decodedKey = decodePostMetricKeyOption(rawMetricKey);
      if (Option.isNone(decodedKey)) {
        continue;
      }

      const metricKey = decodedKey.value;
      const meta = yield* resolveOrganicEntryMetadata({
        entry,
        maybeSnapshots: input.maybeSnapshots,
        metricKey,
        rawMetricKey,
        workspaceId,
      });

      const retentionCutoffMs = retentionCutoffForPlatform(
        entry.platform,
        input.shortCutoffMs,
        input.defaultCutoffMs,
      );

      const shouldForget =
        overLimit.has(rawMetricKey) ||
        shouldForgetOrganicMetric({
          connections: context.connections,
          platform: entry.platform,
          retentionCutoffMs,
          socialAccountId: meta.socialAccountId,
          syncedAtMs: meta.syncedAtMs,
          tokensByAccountId: context.tokensByAccountId,
        });

      if (shouldForget) {
        const purged = yield* forgetAndPurgeOrganicPostMetric({
          headers: input.headers,
          maybeSnapshots: input.maybeSnapshots,
          metricKey,
          peal: input.peal,
          worker: "scheduled-job-prune",
          workspaceId,
        });
        forgotten += purged ? 1 : 0;
      } else {
        eventsTrimmed += yield* pruneAgedActiveOrganicPostEvents({
          cutoffMs: retentionCutoffMs,
          maybeSnapshots: input.maybeSnapshots,
          metricKey,
          platform: entry.platform,
          syncedAtMs: meta.syncedAtMs,
          workspaceId,
        });
      }
    }

    return { eventsTrimmed, forgotten };
  }).pipe(
    isolateWorkerItemDefect({
      fallback: () => EMPTY_RETENTION_SUMMARY,
      message: "Unexpected defect while pruning domain organic post metrics for workspace",
      operation: "prune_domain_organic_metrics",
      worker: "scheduled-job-prune",
      workspaceId: input.rawWorkspaceId,
    }),
  );

/**
 * Hourly domain-log retention sweep for organic post metrics held in `PostMetricSnapshot`
 * and `WorkspaceAnalytics`:
 * - Purges YouTube and X posts older than 29 days (`SHORT_ANALYTICS_RETENTION_DAYS`)
 * - Purges all other platforms' posts older than 90 days (`ANALYTICS_RETENTION_DAYS`)
 * - Purges posts for disconnected social accounts and opted-out X accounts
 * - Purges the posts of an account past `maxListedPostsPerAccount`
 * - Trims aged historical `OrganicPostMetricsRecorded` events (>29d / >90d) on active posts
 *   while preserving current counts and monotonic stream version counters.
 */
export const pruneDomainOrganicMetricsOnce = (
  nowMs: number,
): Effect.Effect<DomainOrganicRetentionSummary, never, OperationalStore> =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    const maybeAuth = yield* Effect.serviceOption(AuthService);
    const maybePeal = yield* Effect.serviceOption(PealApi.Client);

    if (Option.isNone(maybeAuth) || Option.isNone(maybePeal)) {
      return EMPTY_RETENTION_SUMMARY;
    }

    const maybeSnapshots = yield* Effect.serviceOption(PostMetricSnapshot);
    const maybeSql = yield* Effect.serviceOption(SqlClient);
    const headers = yield* maybeAuth.value.internalSystemHeaders("domain-analytics-retention");
    const workspaceIds = yield* discoverRetentionWorkspaces(store, maybeSql);

    if (workspaceIds.length === 0) {
      return EMPTY_RETENTION_SUMMARY;
    }

    const shortCutoffMs = nowMs - SHORT_ANALYTICS_RETENTION_DAYS * ANALYTICS_DAY_MS;
    const defaultCutoffMs = nowMs - ANALYTICS_RETENTION_DAYS * ANALYTICS_DAY_MS;

    const summaries = yield* Effect.forEach(
      workspaceIds,
      (rawWorkspaceId) =>
        pruneWorkspaceDomainOrganicMetrics({
          defaultCutoffMs,
          headers,
          maybeSnapshots,
          peal: maybePeal.value,
          rawWorkspaceId,
          shortCutoffMs,
          store,
        }),
      { concurrency: 4 },
    );

    let forgotten = 0;
    let eventsTrimmed = 0;
    for (const summary of summaries) {
      forgotten += summary.forgotten;
      eventsTrimmed += summary.eventsTrimmed;
    }

    return { eventsTrimmed, forgotten };
  });
