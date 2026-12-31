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
import * as Array from "effect/Array";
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
import {
  listPostgresAgedPostMetricKeys,
  listPostgresRetentionWorkspaces,
  listPostgresWorkspaceAnalyticsIds,
} from "../runtime/PostgresClusterRuntime.ts";
import type { PealWorkerName } from "./WorkerMetrics.ts";
import {
  formatTaggedError,
  isolateWorkerItemDefect,
  orElseWarnWorkerFailure,
  warnWorkerFailure,
} from "./WorkerMetrics.ts";

const ANALYTICS_DAY_MS = 24 * 60 * 60 * 1000;
const SHORT_RETENTION_PLATFORMS = new Set(["youtube", "x"]);

const decodeWorkspaceIdOption = Schema.decodeOption(WorkspaceId);
const decodePostMetricKeyOption = Schema.decodeOption(PostMetricKey);

export interface DomainOrganicRetentionSummary {
  readonly eventsTrimmed: number;
  readonly forgotten: number;
  readonly ok: boolean;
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

    let ok = true;
    if (Option.isSome(input.maybeSnapshots)) {
      ok = yield* input.maybeSnapshots.value.compact(metricKey, CompactPostMetricSnapshot).pipe(
        Effect.as(true),
        orElseWarnWorkerFailure({
          entityId: metricKey,
          fallback: () => false,
          message: "Failed to compact a purged PostMetricSnapshot in domain log",
          operation: "compact_post_metric_snapshot",
          worker: input.worker,
          workspaceId,
        }),
      );
    }

    return ok;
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
 */
const pruneAgedActiveOrganicPostEventsDetailed = (input: {
  readonly cutoffMs: number;
  readonly maybeSnapshots: Option.Option<(typeof PostMetricSnapshot)["Service"]>;
  readonly metricKey: PostMetricKey;
  readonly platform: string;
  readonly workspaceId: WorkspaceId;
}): Effect.Effect<{ readonly changed: number; readonly ok: boolean }> => {
  if (Option.isNone(input.maybeSnapshots)) {
    return Effect.succeed({ changed: 0, ok: true });
  }

  const cutoff = DateTime.makeUnsafe(input.cutoffMs);
  const cutoffHour = DateTime.formatIso(cutoff).slice(0, 13);
  const rewriteId = `prune_aged:${input.platform}:${cutoffHour}`;

  return input.maybeSnapshots.value
    .rewrite(input.metricKey, new PruneExpiredOrganicPostMetrics({ cutoff }), { rewriteId })
    .pipe(
      Effect.map((receipt) => ({ changed: receipt.changed, ok: true })),
      orElseWarnWorkerFailure({
        entityId: input.metricKey,
        fallback: () => ({ changed: 0, ok: false }),
        message: "Failed to trim aged organic post metric events on active snapshot",
        operation: "prune_aged_organic_post_metrics",
        worker: "scheduled-job-prune",
        workspaceId: input.workspaceId,
      }),
      isolateWorkerItemDefect({
        entityId: input.metricKey,
        fallback: () => ({ changed: 0, ok: false }),
        message: "Unexpected defect while trimming aged organic post metric events",
        operation: "prune_aged_organic_post_metrics",
        worker: "scheduled-job-prune",
        workspaceId: input.workspaceId,
      }),
    );
};

export const pruneAgedActiveOrganicPostEvents = (input: {
  readonly cutoffMs: number;
  readonly maybeSnapshots: Option.Option<(typeof PostMetricSnapshot)["Service"]>;
  readonly metricKey: PostMetricKey;
  readonly platform: string;
  readonly workspaceId: WorkspaceId;
}): Effect.Effect<number> =>
  pruneAgedActiveOrganicPostEventsDetailed(input).pipe(Effect.map((result) => result.changed));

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

export const discoverRetentionWorkspacesDetailed = (
  store: OperationalStore["Service"],
  maybeSql: Option.Option<SqlClient>,
): Effect.Effect<{ readonly ok: boolean; readonly workspaceIds: readonly string[] }> =>
  Effect.gen(function* () {
    const result = Option.isSome(maybeSql)
      ? yield* listPostgresWorkspaceAnalyticsIds(maybeSql.value).pipe(
          Effect.map((workspaceIds) => ({ ok: true, workspaceIds })),
          orElseWarnWorkerFailure({
            fallback: () => ({ ok: false, workspaceIds: [] as readonly string[] }),
            message:
              "Failed to list WorkspaceAnalytics workspaces from Postgres for domain retention",
            operation: "list_postgres_analytics_workspaces",
            worker: "scheduled-job-prune",
          }),
        )
      : yield* store.listDistinctWorkspaces.pipe(
          Effect.map((workspaceIds) => ({ ok: true, workspaceIds })),
          orElseWarnWorkerFailure({
            fallback: () => ({ ok: false, workspaceIds: [] as readonly string[] }),
            message:
              "Failed to list workspaces from operational store for domain analytics retention",
            operation: "list_domain_analytics_workspaces",
            worker: "scheduled-job-prune",
          }),
        );

    const unique = new Set<string>(result.workspaceIds);
    unique.delete("");

    return {
      ok: result.ok,
      workspaceIds: globalThis.Array.from(unique).toSorted(),
    };
  });

export const discoverRetentionWorkspaces = (
  store: OperationalStore["Service"],
  maybeSql: Option.Option<SqlClient>,
): Effect.Effect<readonly string[]> =>
  discoverRetentionWorkspacesDetailed(store, maybeSql).pipe(
    Effect.map((result) => result.workspaceIds),
  );

const resolveOrganicEntryMetadata = (input: {
  readonly entry: OrganicEntryShape;
  readonly maybeSnapshots: Option.Option<(typeof PostMetricSnapshot)["Service"]>;
  readonly metricKey: PostMetricKey;
  readonly rawMetricKey: string;
  readonly workspaceId: WorkspaceId;
}): Effect.Effect<{
  readonly ok: boolean;
  readonly socialAccountId: string | undefined;
  readonly syncedAtMs: number | undefined;
}> =>
  Effect.gen(function* () {
    let socialAccountId = input.entry.socialAccountId;
    let syncedAtMs =
      input.entry.syncedAt !== undefined ? DateTime.toEpochMillis(input.entry.syncedAt) : undefined;
    let ok = true;

    if (
      (socialAccountId === undefined || syncedAtMs === undefined) &&
      Option.isSome(input.maybeSnapshots)
    ) {
      const aggResult = yield* input.maybeSnapshots.value.get(input.metricKey).pipe(
        Effect.map((state) => ({ ok: true, state })),
        orElseWarnWorkerFailure({
          entityId: input.metricKey,
          fallback: () => ({ ok: false, state: null }),
          message: "Failed to read PostMetricSnapshot aggregate during domain retention",
          operation: "read_post_metric_snapshot_for_retention",
          worker: "scheduled-job-prune",
          workspaceId: input.workspaceId,
        }),
      );

      ok = aggResult.ok;
      if (aggResult.state?._tag === "Recorded") {
        socialAccountId ??= aggResult.state.socialAccountId;
        syncedAtMs ??= DateTime.toEpochMillis(aggResult.state.syncedAt);
      }
    }

    return {
      ok,
      socialAccountId: socialAccountId ?? parseAccountIdFromMetricKey(input.rawMetricKey),
      syncedAtMs,
    };
  });

const retentionCutoffForPlatform = (
  platform: string,
  {
    shortCutoffMs,
    defaultCutoffMs,
  }: { readonly shortCutoffMs: number; readonly defaultCutoffMs: number },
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
    const analyticsResult = yield* input.peal.WorkspaceAnalytics.get(input.workspaceId, {
      headers: input.headers,
    }).pipe(
      Effect.map((view) => ({ ok: true, view })),
      orElseWarnWorkerFailure({
        fallback: () => ({ ok: false, view: null }),
        message: "Failed to read WorkspaceAnalytics during domain organic metrics retention",
        operation: "read_workspace_analytics_for_retention",
        worker: "scheduled-job-prune",
        workspaceId: input.workspaceId,
      }),
    );

    if (!analyticsResult.ok) {
      return { _tag: "Failed" as const };
    }

    const entries =
      analyticsResult.view !== null ? Object.entries(analyticsResult.view.organicPosts) : [];
    if (entries.length === 0) {
      return { _tag: "Empty" as const };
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

      return { _tag: "Failed" as const };
    }

    const connectionsResult = yield* input.peal.WorkspaceConnections.get(input.workspaceId, {
      headers: input.headers,
    }).pipe(
      Effect.map((view) => ({ ok: true, view })),
      orElseWarnWorkerFailure({
        fallback: () => ({ ok: false, view: null }),
        message: "Failed to read WorkspaceConnections during domain organic metrics retention",
        operation: "read_workspace_connections_for_retention",
        worker: "scheduled-job-prune",
        workspaceId: input.workspaceId,
      }),
    );

    return {
      _tag: "Ready" as const,
      connections: connectionsResult.view !== null ? connectionsResult.view.connections : null,
      connectionsOk: connectionsResult.ok,
      entries,
      tokensByAccountId: new Map(
        tokensResult.success.map((token) => [token.accountRefId, token] as const),
      ),
    };
  });

const EMPTY_RETENTION_SUMMARY: DomainOrganicRetentionSummary = {
  eventsTrimmed: 0,
  forgotten: 0,
  ok: true,
};

const FAILED_RETENTION_SUMMARY: DomainOrganicRetentionSummary = {
  eventsTrimmed: 0,
  forgotten: 0,
  ok: false,
};

interface ActiveOrganicEntry {
  readonly cutoffMs: number;
  readonly metricKey: PostMetricKey;
  readonly platform: string;
}

interface ProcessedOrganicEntryResult {
  readonly activeEntry: ActiveOrganicEntry | null;
  readonly forgotten: number;
  readonly ok: boolean;
}

const EMPTY_PROCESSED_ORGANIC_ENTRY: ProcessedOrganicEntryResult = {
  activeEntry: null,
  forgotten: 0,
  ok: true,
};

const trimAgedActiveOrganicPosts = (input: {
  readonly activeEntries: readonly ActiveOrganicEntry[];
  readonly maybeSnapshots: Option.Option<(typeof PostMetricSnapshot)["Service"]>;
  readonly maybeSql: Option.Option<SqlClient>;
  readonly workspaceId: WorkspaceId;
}): Effect.Effect<{ readonly eventsTrimmed: number; readonly ok: boolean }> =>
  Effect.gen(function* () {
    const agedMetricKeys = Option.isSome(input.maybeSql)
      ? yield* listPostgresAgedPostMetricKeys(
          input.maybeSql.value,
          input.activeEntries.map((entry) => ({
            cutoffIso: DateTime.formatIso(DateTime.makeUnsafe(entry.cutoffMs)),
            metricKey: entry.metricKey,
          })),
        ).pipe(
          Effect.asSome,
          orElseWarnWorkerFailure({
            fallback: () => Option.none<ReadonlySet<string>>(),
            message:
              "Failed to pre-filter aged PostMetricSnapshot events in Postgres; falling back to per-post trim",
            operation: "list_postgres_aged_post_metric_keys",
            worker: "scheduled-job-prune",
            workspaceId: input.workspaceId,
          }),
        )
      : Option.none<ReadonlySet<string>>();

    let eventsTrimmed = 0;
    let ok = true;
    for (const active of input.activeEntries) {
      if (Option.isSome(agedMetricKeys) && !agedMetricKeys.value.has(active.metricKey)) {
        continue;
      }
      const trimResult = yield* pruneAgedActiveOrganicPostEventsDetailed({
        cutoffMs: active.cutoffMs,
        maybeSnapshots: input.maybeSnapshots,
        metricKey: active.metricKey,
        platform: active.platform,
        workspaceId: input.workspaceId,
      });
      eventsTrimmed += trimResult.changed;
      ok = ok && trimResult.ok;
    }

    return { eventsTrimmed, ok };
  });

const processOrganicMetricRetentionEntry = (input: {
  readonly connections: Readonly<Record<string, DomainConnectionShape>> | null;
  readonly defaultCutoffMs: number;
  readonly entry: OrganicEntryShape;
  readonly headers: Headers.Headers;
  readonly maybeSnapshots: Option.Option<(typeof PostMetricSnapshot)["Service"]>;
  readonly overLimit: ReadonlySet<string>;
  readonly peal: (typeof PealApi.Client)["Service"];
  readonly rawMetricKey: string;
  readonly shortCutoffMs: number;
  readonly tokensByAccountId: ReadonlyMap<string, EncryptedOAuthTokenRecord>;
  readonly workspaceId: WorkspaceId;
}): Effect.Effect<ProcessedOrganicEntryResult> =>
  Effect.gen(function* () {
    const decodedKey = decodePostMetricKeyOption(input.rawMetricKey);
    if (Option.isNone(decodedKey)) {
      return EMPTY_PROCESSED_ORGANIC_ENTRY;
    }

    const metricKey = decodedKey.value;
    const meta = yield* resolveOrganicEntryMetadata({
      entry: input.entry,
      maybeSnapshots: input.maybeSnapshots,
      metricKey,
      rawMetricKey: input.rawMetricKey,
      workspaceId: input.workspaceId,
    });

    const retentionCutoffMs = retentionCutoffForPlatform(input.entry.platform, {
      shortCutoffMs: input.shortCutoffMs,
      defaultCutoffMs: input.defaultCutoffMs,
    });

    const shouldForget =
      input.overLimit.has(input.rawMetricKey) ||
      shouldForgetOrganicMetric({
        connections: input.connections,
        platform: input.entry.platform,
        retentionCutoffMs,
        socialAccountId: meta.socialAccountId,
        syncedAtMs: meta.syncedAtMs,
        tokensByAccountId: input.tokensByAccountId,
      });

    if (shouldForget) {
      const purged = yield* forgetAndPurgeOrganicPostMetric({
        headers: input.headers,
        maybeSnapshots: input.maybeSnapshots,
        metricKey,
        peal: input.peal,
        worker: "scheduled-job-prune",
        workspaceId: input.workspaceId,
      });

      return {
        activeEntry: null,
        forgotten: purged ? 1 : 0,
        ok: meta.ok && purged,
      };
    }

    return {
      activeEntry: Option.isSome(input.maybeSnapshots)
        ? {
            cutoffMs: retentionCutoffMs,
            metricKey,
            platform: input.entry.platform,
          }
        : null,
      forgotten: 0,
      ok: meta.ok,
    };
  });

const pruneWorkspaceDomainOrganicMetrics = (input: {
  readonly defaultCutoffMs: number;
  readonly headers: Headers.Headers;
  readonly maybeSnapshots: Option.Option<(typeof PostMetricSnapshot)["Service"]>;
  readonly maybeSql: Option.Option<SqlClient>;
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
    if (context._tag === "Empty") {
      return EMPTY_RETENTION_SUMMARY;
    }
    if (context._tag === "Failed") {
      return FAILED_RETENTION_SUMMARY;
    }

    let forgotten = 0;
    let ok = context.connectionsOk;
    const overLimit = metricKeysOverLimit(context.entries);
    const activeEntries: ActiveOrganicEntry[] = [];

    for (const [rawMetricKey, entry] of context.entries) {
      const item = yield* processOrganicMetricRetentionEntry({
        connections: context.connections,
        defaultCutoffMs: input.defaultCutoffMs,
        entry,
        headers: input.headers,
        maybeSnapshots: input.maybeSnapshots,
        overLimit,
        peal: input.peal,
        rawMetricKey,
        shortCutoffMs: input.shortCutoffMs,
        tokensByAccountId: context.tokensByAccountId,
        workspaceId,
      });
      forgotten += item.forgotten;
      ok = ok && item.ok;
      if (item.activeEntry !== null) {
        activeEntries.push(item.activeEntry);
      }
    }

    const trimmed = yield* trimAgedActiveOrganicPosts({
      activeEntries,
      maybeSnapshots: input.maybeSnapshots,
      maybeSql: input.maybeSql,
      workspaceId,
    });

    return {
      eventsTrimmed: trimmed.eventsTrimmed,
      forgotten,
      ok: ok && trimmed.ok,
    };
  }).pipe(
    isolateWorkerItemDefect({
      fallback: () => FAILED_RETENTION_SUMMARY,
      message: "Unexpected defect while pruning domain organic post metrics for workspace",
      operation: "prune_domain_organic_metrics",
      worker: "scheduled-job-prune",
      workspaceId: input.rawWorkspaceId,
    }),
  );

const EMPTY_POSTGRES_RETENTION_WORKSPACES = {
  adsWorkspaces: [] as readonly string[],
  analyticsWorkspaces: [] as readonly string[],
};

export const discoverPostgresRetentionWorkspaces = (
  sql: SqlClient,
): Effect.Effect<{
  readonly ok: boolean;
  readonly workspaces: {
    readonly adsWorkspaces: readonly string[];
    readonly analyticsWorkspaces: readonly string[];
  };
}> =>
  listPostgresRetentionWorkspaces(sql).pipe(
    Effect.map((workspaces) => ({ ok: true, workspaces })),
    orElseWarnWorkerFailure({
      fallback: () => ({ ok: false, workspaces: EMPTY_POSTGRES_RETENTION_WORKSPACES }),
      message: "Failed to list retention workspaces from Postgres for domain retention",
      operation: "list_postgres_analytics_workspaces",
      worker: "scheduled-job-prune",
    }),
  );

/**
 * Hourly domain-log retention sweep for organic post metrics held in `PostMetricSnapshot`
 * and `WorkspaceAnalytics`:
 * - Purges YouTube and X posts older than 27 days (`SHORT_ANALYTICS_RETENTION_DAYS`)
 * - Purges all other platforms' posts older than 90 days (`ANALYTICS_RETENTION_DAYS`)
 * - Purges posts for disconnected social accounts and opted-out X accounts
 * - Purges the posts of an account past `maxListedPostsPerAccount`
 * - Trims aged historical `OrganicPostMetricsRecorded` events (>27d / >90d) on active posts
 *   while preserving current counts and monotonic stream version counters.
 */
export const pruneDomainOrganicMetricsOnce = (
  nowMs: number,
  analyticsWorkspaces?: readonly string[],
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
    let workspaceIds: readonly string[];
    let discoveryOk = true;
    if (analyticsWorkspaces !== undefined) {
      workspaceIds = analyticsWorkspaces;
    } else if (Option.isSome(maybeSql)) {
      const discovered = yield* discoverPostgresRetentionWorkspaces(maybeSql.value);
      discoveryOk = discovered.ok;
      workspaceIds = discovered.workspaces.analyticsWorkspaces;
    } else {
      const discovery = yield* discoverRetentionWorkspacesDetailed(store, maybeSql);
      discoveryOk = discovery.ok;
      workspaceIds = discovery.workspaceIds;
    }

    if (Array.isReadonlyArrayEmpty(workspaceIds)) {
      return { eventsTrimmed: 0, forgotten: 0, ok: discoveryOk };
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
          maybeSql,
          peal: maybePeal.value,
          rawWorkspaceId,
          shortCutoffMs,
          store,
        }),
      { concurrency: 4 },
    );

    let forgotten = 0;
    let eventsTrimmed = 0;
    let ok = discoveryOk;
    for (const summary of summaries) {
      forgotten += summary.forgotten;
      eventsTrimmed += summary.eventsTrimmed;
      if (!summary.ok) {
        ok = false;
      }
    }

    return { eventsTrimmed, forgotten, ok };
  });
