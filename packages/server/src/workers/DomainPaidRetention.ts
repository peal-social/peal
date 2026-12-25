import {
  AdAccount,
  AdCampaignSnapshot,
  PealApi,
  PurgeAdCampaignSnapshot,
  RecordAdAccountCleanup,
  ScrubDisconnectedAdAccount,
  UnlistPurgedAdCampaign,
  adCampaignSnapshotKey,
  isCleanedUpAdAccount,
} from "@peal/domain";
import type { AdAccountStatus } from "@peal/shared/Ads";
import { AdAccountId, WorkspaceId } from "@peal/shared/Ids";
import type { AdCampaignId } from "@peal/shared/Ids";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import { AuthService } from "../auth/AuthService.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import {
  listPostgresAdTokenWorkspaceIds,
  listPostgresWorkspaceAdsViewIds,
  listPostgresWorkspaceAnalyticsViewIds,
} from "../runtime/PostgresClusterRuntime.ts";
import {
  formatTaggedError,
  isolateWorkerItemDefect,
  orElseWarnWorkerFailure,
  warnWorkerFailure,
} from "./WorkerMetrics.ts";

const decodeWorkspaceIdOption = Schema.decodeOption(WorkspaceId);
const decodeAdAccountIdOption = Schema.decodeOption(AdAccountId);

export interface DomainPaidRetentionSummary {
  readonly disconnectedAdAccountsScrubbed: number;
  readonly domainPaidCampaignsPurged: number;
  readonly leftoverAdTokensDeleted: number;
}

const EMPTY_PAID_RETENTION_SUMMARY: DomainPaidRetentionSummary = {
  disconnectedAdAccountsScrubbed: 0,
  domainPaidCampaignsPurged: 0,
  leftoverAdTokensDeleted: 0,
};

const purgePaidCampaignSnapshot = (input: {
  readonly adAccountId: AdAccountId;
  readonly campaignId: AdCampaignId;
  readonly campaignSnapshots: (typeof AdCampaignSnapshot)["Service"];
  readonly headers: Headers.Headers;
  readonly key: ReturnType<typeof adCampaignSnapshotKey>;
  readonly peal: (typeof PealApi.Client)["Service"];
  readonly workspaceId: WorkspaceId;
}): Effect.Effect<boolean> =>
  input.campaignSnapshots.rewrite(input.key, new PurgeAdCampaignSnapshot()).pipe(
    Effect.andThen(
      input.peal.UnlistPurgedAdCampaign(
        new UnlistPurgedAdCampaign({
          adAccountId: input.adAccountId,
          campaignId: input.campaignId,
          workspaceId: input.workspaceId,
        }),
        { headers: input.headers },
      ),
    ),
    // The event that took it out of the list names the campaign, so it goes too.
    Effect.andThen(input.campaignSnapshots.rewrite(input.key, new PurgeAdCampaignSnapshot())),
    Effect.as(true),
    orElseWarnWorkerFailure({
      entityId: input.key,
      fallback: () => false,
      message: "Failed to purge AdCampaignSnapshot history from domain log",
      operation: "purge_ad_campaign_snapshot",
      worker: "scheduled-job-prune",
      workspaceId: input.workspaceId,
    }),
    isolateWorkerItemDefect({
      entityId: `${input.adAccountId}:${input.campaignId}`,
      fallback: () => false,
      message: "Unexpected defect while purging AdCampaignSnapshot history from domain log",
      operation: "purge_ad_campaign_snapshot",
      worker: "scheduled-job-prune",
      workspaceId: input.workspaceId,
    }),
  );

const scrubDisconnectedAdAccount = (input: {
  readonly adAccountId: AdAccountId;
  readonly adAccounts: (typeof AdAccount)["Service"];
  readonly headers: Headers.Headers;
  readonly peal: (typeof PealApi.Client)["Service"];
  /** Set once the list shows the account as cleaned up. */
  readonly rewriteId?: string;
  readonly workspaceId: WorkspaceId;
}): Effect.Effect<number> =>
  input.adAccounts
    .rewrite(
      input.adAccountId,
      new ScrubDisconnectedAdAccount(),
      input.rewriteId !== undefined ? { rewriteId: input.rewriteId } : undefined,
    )
    .pipe(
      Effect.tap(() =>
        input.rewriteId === undefined
          ? input.peal.RecordAdAccountCleanup(
              new RecordAdAccountCleanup({
                adAccountId: input.adAccountId,
                workspaceId: input.workspaceId,
              }),
              { headers: input.headers },
            )
          : Effect.void,
      ),
      Effect.map((receipt) => (receipt.changed > 0 ? 1 : 0)),
      orElseWarnWorkerFailure({
        entityId: input.adAccountId,
        fallback: () => 0,
        message: "Failed to scrub disconnected AdAccount history in domain log",
        operation: "scrub_disconnected_ad_account",
        worker: "scheduled-job-prune",
        workspaceId: input.workspaceId,
      }),
      isolateWorkerItemDefect({
        entityId: input.adAccountId,
        fallback: () => 0,
        message: "Unexpected defect while scrubbing disconnected AdAccount history in domain log",
        operation: "scrub_disconnected_ad_account",
        worker: "scheduled-job-prune",
        workspaceId: input.workspaceId,
      }),
    );

const deleteLeftoverDisconnectedAdToken = (input: {
  readonly accountRefId: string;
  readonly store: OperationalStore["Service"];
  readonly workspaceId: WorkspaceId;
}): Effect.Effect<boolean> =>
  input.store.deleteEncryptedToken(input.workspaceId, input.accountRefId).pipe(
    Effect.as(true),
    orElseWarnWorkerFailure({
      entityId: input.accountRefId,
      fallback: () => false,
      message: "Failed to delete leftover OAuth token for disconnected ad account",
      operation: "delete_leftover_ad_token",
      worker: "scheduled-job-prune",
      workspaceId: input.workspaceId,
    }),
    isolateWorkerItemDefect({
      entityId: input.accountRefId,
      fallback: () => false,
      message: "Unexpected defect while deleting leftover OAuth token for disconnected ad account",
      operation: "delete_leftover_ad_token",
      worker: "scheduled-job-prune",
      workspaceId: input.workspaceId,
    }),
  );

const repairLeftoverAdTokens = (input: {
  readonly activeTokenAccountIds: Set<string>;
  readonly isDisconnected: (adAccountId: string) => boolean;
  readonly store: OperationalStore["Service"];
  readonly tokenAccountIds: readonly string[];
  readonly workspaceId: WorkspaceId;
}): Effect.Effect<number> =>
  Effect.gen(function* () {
    let deletedCount = 0;
    for (const accountRefId of input.tokenAccountIds) {
      if (!input.isDisconnected(accountRefId)) {
        continue;
      }

      const deleted = yield* deleteLeftoverDisconnectedAdToken({
        accountRefId,
        store: input.store,
        workspaceId: input.workspaceId,
      });
      if (deleted) {
        input.activeTokenAccountIds.delete(accountRefId);
        deletedCount += 1;
      }
    }

    return deletedCount;
  });

const purgeDisconnectedCampaignSnapshots = (input: {
  readonly activeTokenAccountIds: ReadonlySet<string>;
  readonly headers: Headers.Headers;
  readonly isDisconnected: (adAccountId: string) => boolean;
  readonly maybeCampaignSnapshots: Option.Option<(typeof AdCampaignSnapshot)["Service"]>;
  readonly paidCampaigns: Readonly<
    Record<string, { readonly adAccountId: AdAccountId; readonly campaignId: AdCampaignId }>
  >;
  readonly peal: (typeof PealApi.Client)["Service"];
  readonly workspaceId: WorkspaceId;
}): Effect.Effect<number> =>
  Effect.gen(function* () {
    if (Option.isNone(input.maybeCampaignSnapshots)) {
      return 0;
    }

    const campaignSnapshots = input.maybeCampaignSnapshots.value;
    let purgedCount = 0;
    for (const row of Object.values(input.paidCampaigns)) {
      if (
        input.activeTokenAccountIds.has(row.adAccountId) &&
        !input.isDisconnected(row.adAccountId)
      ) {
        continue;
      }

      const purged = yield* purgePaidCampaignSnapshot({
        adAccountId: row.adAccountId,
        campaignId: row.campaignId,
        campaignSnapshots,
        headers: input.headers,
        key: adCampaignSnapshotKey(input.workspaceId, row.adAccountId, row.campaignId),
        peal: input.peal,
        workspaceId: input.workspaceId,
      });
      if (purged) {
        purgedCount += 1;
      }
    }

    return purgedCount;
  });

const scrubDisconnectedAdAccounts = (input: {
  readonly accounts: Readonly<
    Record<
      string,
      {
        readonly currentMonthSpendCents: number;
        readonly displayName: string;
        readonly status: AdAccountStatus;
      }
    >
  >;
  readonly headers: Headers.Headers;
  readonly maybeAdAccounts: Option.Option<(typeof AdAccount)["Service"]>;
  readonly peal: (typeof PealApi.Client)["Service"];
  readonly utcDay: string;
  readonly workspaceId: WorkspaceId;
}): Effect.Effect<number> =>
  Effect.gen(function* () {
    if (Option.isNone(input.maybeAdAccounts)) {
      return 0;
    }

    const adAccounts = input.maybeAdAccounts.value;
    const dailyRewriteId = `scrub_disconnected:${input.utcDay}`;
    const disconnected = Object.entries(input.accounts).filter(
      ([, account]) => account.status === "disconnected",
    );
    let scrubbedCount = 0;

    for (const [rawAdAccountId, account] of disconnected) {
      const decodedAccountId = decodeAdAccountIdOption(rawAdAccountId);
      if (Option.isNone(decodedAccountId)) {
        continue;
      }

      // Only rate-limit receipts with the daily key once the view already looks scrubbed;
      // an account that still shows spend or a real name (e.g. reconnected and disconnected
      // again on the same UTC day) must always scrub immediately.
      scrubbedCount += yield* scrubDisconnectedAdAccount({
        adAccountId: decodedAccountId.value,
        adAccounts,
        headers: input.headers,
        peal: input.peal,
        ...(isCleanedUpAdAccount(account) ? { rewriteId: dailyRewriteId } : {}),
        workspaceId: input.workspaceId,
      });
    }

    return scrubbedCount;
  });

interface PaidRetentionWorkspaceCandidate {
  readonly readAdsView: boolean;
  readonly readAnalyticsView: boolean;
  readonly workspaceId: string;
}

const discoverPaidRetentionWorkspaces = (
  store: OperationalStore["Service"],
  maybeSql: Option.Option<SqlClient>,
): Effect.Effect<readonly PaidRetentionWorkspaceCandidate[]> =>
  Effect.gen(function* () {
    if (Option.isNone(maybeSql)) {
      const storeWorkspaces = yield* store.listDistinctWorkspaces.pipe(
        orElseWarnWorkerFailure({
          fallback: () => [] as readonly string[],
          message: "Failed to list workspaces from operational store for domain paid retention",
          operation: "list_domain_paid_workspaces",
          worker: "scheduled-job-prune",
        }),
      );
      const unique = new Set<string>(storeWorkspaces);
      unique.delete("");

      return Array.from(unique)
        .toSorted()
        .map((workspaceId) => ({
          readAdsView: true,
          readAnalyticsView: true,
          workspaceId,
        }));
    }

    const sql = maybeSql.value;
    const queryIds = (
      effect: Effect.Effect<readonly string[], SqlError.SqlError | Schema.SchemaError>,
      operation: string,
      message: string,
    ): Effect.Effect<readonly string[] | null> =>
      effect.pipe(
        orElseWarnWorkerFailure({
          fallback: (): readonly string[] | null => null,
          message,
          operation,
          worker: "scheduled-job-prune",
        }),
      );

    const [adsViewIds, analyticsViewIds, adTokenIds] = yield* Effect.all(
      [
        queryIds(
          listPostgresWorkspaceAdsViewIds(sql),
          "list_postgres_ads_workspaces",
          "Failed to list WorkspaceAds workspaces from Postgres for domain paid retention",
        ),
        queryIds(
          listPostgresWorkspaceAnalyticsViewIds(sql),
          "list_postgres_analytics_workspaces",
          "Failed to list WorkspaceAnalytics workspaces from Postgres for domain paid retention",
        ),
        queryIds(
          listPostgresAdTokenWorkspaceIds(sql),
          "list_postgres_ad_token_workspaces",
          "Failed to list workspaces with ad tokens from Postgres for domain paid retention",
        ),
      ],
      { concurrency: 3 },
    );

    const adsViewSet = adsViewIds === null ? null : new Set(adsViewIds);
    const analyticsViewSet = analyticsViewIds === null ? null : new Set(analyticsViewIds);
    const unique = new Set<string>([
      ...(adsViewIds ?? []),
      ...(analyticsViewIds ?? []),
      ...(adTokenIds ?? []),
    ]);
    unique.delete("");

    return Array.from(unique)
      .toSorted()
      .map((workspaceId) => ({
        readAdsView: adsViewSet === null || adsViewSet.has(workspaceId),
        readAnalyticsView: analyticsViewSet === null || analyticsViewSet.has(workspaceId),
        workspaceId,
      }));
  });

const loadDisconnectedTokenAccountsWithoutAdsView = (input: {
  readonly maybeAdAccounts: Option.Option<(typeof AdAccount)["Service"]>;
  readonly tokenAccountIds: readonly string[];
  readonly workspaceId: WorkspaceId;
}): Effect.Effect<
  Readonly<
    Record<
      string,
      {
        readonly currentMonthSpendCents: number;
        readonly displayName: string;
        readonly status: AdAccountStatus;
      }
    >
  >
> =>
  Effect.gen(function* () {
    if (Option.isNone(input.maybeAdAccounts)) {
      return {};
    }

    const adAccounts = input.maybeAdAccounts.value;
    const disconnected: Record<
      string,
      {
        readonly currentMonthSpendCents: number;
        readonly displayName: string;
        readonly status: AdAccountStatus;
      }
    > = {};

    for (const accountRefId of input.tokenAccountIds) {
      const decodedAccountId = decodeAdAccountIdOption(accountRefId);
      if (Option.isNone(decodedAccountId)) {
        continue;
      }

      const aggState = yield* adAccounts.get(decodedAccountId.value).pipe(
        orElseWarnWorkerFailure({
          entityId: accountRefId,
          fallback: () => null,
          message: "Failed to read AdAccount aggregate during domain paid retention",
          operation: "read_ad_account_for_retention",
          worker: "scheduled-job-prune",
          workspaceId: input.workspaceId,
        }),
      );
      if (
        aggState?._tag === "Connected" &&
        aggState.workspaceId === input.workspaceId &&
        aggState.status === "disconnected"
      ) {
        disconnected[accountRefId] = {
          currentMonthSpendCents: aggState.currentMonthSpendCents,
          displayName: aggState.displayName,
          status: "disconnected",
        };
      }
    }

    return disconnected;
  });

const pruneWorkspaceDomainPaidData = (input: {
  readonly headers: Headers.Headers;
  readonly maybeAdAccounts: Option.Option<(typeof AdAccount)["Service"]>;
  readonly maybeCampaignSnapshots: Option.Option<(typeof AdCampaignSnapshot)["Service"]>;
  readonly peal: (typeof PealApi.Client)["Service"];
  readonly rawWorkspaceId: string;
  readonly readAdsView: boolean;
  readonly readAnalyticsView: boolean;
  readonly store: OperationalStore["Service"];
  readonly utcDay: string;
}): Effect.Effect<DomainPaidRetentionSummary> =>
  Effect.gen(function* () {
    const decodedWs = decodeWorkspaceIdOption(input.rawWorkspaceId);
    if (Option.isNone(decodedWs)) {
      return EMPTY_PAID_RETENTION_SUMMARY;
    }

    const workspaceId = decodedWs.value;

    // Abort this workspace if token lookup fails so a transient DB error never
    // mistakes active ad accounts for disconnected ones.
    const tokensResult = yield* input.store
      .listWorkspaceTokens(workspaceId, "ad")
      .pipe(Effect.result);
    if (Result.isFailure(tokensResult)) {
      const formatted = formatTaggedError(tokensResult.failure);
      yield* warnWorkerFailure({
        errorTag: formatted.errorTag,
        message: "Failed to list workspace ad tokens during domain paid retention",
        operation: "list_ad_tokens_for_domain_retention",
        reason: formatted.reason,
        worker: "scheduled-job-prune",
        workspaceId,
      });

      return EMPTY_PAID_RETENTION_SUMMARY;
    }

    const [adsView, analyticsView] = yield* Effect.all(
      [
        input.readAdsView
          ? input.peal.WorkspaceAds.get(workspaceId, { headers: input.headers }).pipe(
              orElseWarnWorkerFailure({
                fallback: () => null,
                message: "Failed to read WorkspaceAds during domain paid retention",
                operation: "read_workspace_ads_for_retention",
                worker: "scheduled-job-prune",
                workspaceId,
              }),
            )
          : Effect.succeed(null),
        input.readAnalyticsView
          ? input.peal.WorkspaceAnalytics.get(workspaceId, { headers: input.headers }).pipe(
              orElseWarnWorkerFailure({
                fallback: () => null,
                message: "Failed to read WorkspaceAnalytics during domain paid retention",
                operation: "read_workspace_analytics_for_paid_retention",
                worker: "scheduled-job-prune",
                workspaceId,
              }),
            )
          : Effect.succeed(null),
      ],
      { concurrency: 2 },
    );

    const tokenAccountIds = tokensResult.success.map((token) => token.accountRefId);
    const activeTokenAccountIds = new Set(tokenAccountIds);
    const fallbackDisconnectedAccounts =
      adsView === null
        ? yield* loadDisconnectedTokenAccountsWithoutAdsView({
            maybeAdAccounts: input.maybeAdAccounts,
            tokenAccountIds,
            workspaceId,
          })
        : {};
    const accounts = adsView !== null ? adsView.accounts : fallbackDisconnectedAccounts;

    const isDisconnected = (adAccountId: string): boolean =>
      accounts[adAccountId]?.status === "disconnected";

    // Step 1: Repair disconnected accounts whose OAuth token deletion failed earlier so
    // `pruneAnalyticsSnapshots` (which runs next) also drops their `paid_ad` rows in this run.
    const leftoverAdTokensDeleted = yield* repairLeftoverAdTokens({
      activeTokenAccountIds,
      isDisconnected,
      store: input.store,
      tokenAccountIds,
      workspaceId,
    });

    // Step 2: Purge paid campaign snapshots whose ad account has no token or is disconnected.
    const domainPaidCampaignsPurged =
      analyticsView !== null
        ? yield* purgeDisconnectedCampaignSnapshots({
            activeTokenAccountIds,
            headers: input.headers,
            isDisconnected,
            maybeCampaignSnapshots: input.maybeCampaignSnapshots,
            paidCampaigns: analyticsView.paidCampaigns,
            peal: input.peal,
            workspaceId,
          })
        : 0;

    // Step 3: Scrub month spend totals, names, and external IDs from disconnected ad accounts.
    const disconnectedAdAccountsScrubbed = yield* scrubDisconnectedAdAccounts({
      accounts,
      headers: input.headers,
      maybeAdAccounts: input.maybeAdAccounts,
      peal: input.peal,
      utcDay: input.utcDay,
      workspaceId,
    });

    return {
      disconnectedAdAccountsScrubbed,
      domainPaidCampaignsPurged,
      leftoverAdTokensDeleted,
    };
  }).pipe(
    isolateWorkerItemDefect({
      fallback: () => EMPTY_PAID_RETENTION_SUMMARY,
      message: "Unexpected defect while pruning domain paid data for workspace",
      operation: "prune_domain_paid_data",
      worker: "scheduled-job-prune",
      workspaceId: input.rawWorkspaceId,
    }),
  );

/**
 * Hourly domain-log retention sweep for paid ad data held in `AdCampaignSnapshot`,
 * `WorkspaceAnalytics.paidCampaigns`, `AdAccount`, and `WorkspaceAds`:
 * 1. Deletes leftover ad tokens whose domain account is already `disconnected`
 * 2. Purges `AdCampaignSnapshot` history (`delete: true`) for accounts without a token or marked `disconnected`
 * 3. Scrubs `AdAccountMonthSpendSynced` events, names, and external IDs on `disconnected` accounts
 *    while preserving the connection record for Change Sheet references.
 */
export const pruneDomainPaidDataOnce = (
  nowMs: number,
): Effect.Effect<DomainPaidRetentionSummary, never, OperationalStore> =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    const maybeAuth = yield* Effect.serviceOption(AuthService);
    const maybePeal = yield* Effect.serviceOption(PealApi.Client);

    if (Option.isNone(maybeAuth) || Option.isNone(maybePeal)) {
      return EMPTY_PAID_RETENTION_SUMMARY;
    }

    const maybeCampaignSnapshots = yield* Effect.serviceOption(AdCampaignSnapshot);
    const maybeAdAccounts = yield* Effect.serviceOption(AdAccount);
    const maybeSql = yield* Effect.serviceOption(SqlClient);
    const headers = yield* maybeAuth.value.internalSystemHeaders("domain-paid-retention");
    const candidates = yield* discoverPaidRetentionWorkspaces(store, maybeSql);
    const utcDay = DateTime.formatIso(DateTime.makeUnsafe(nowMs)).slice(0, 10);

    const summaries = yield* Effect.forEach(
      candidates,
      (candidate) =>
        pruneWorkspaceDomainPaidData({
          headers,
          maybeAdAccounts,
          maybeCampaignSnapshots,
          peal: maybePeal.value,
          rawWorkspaceId: candidate.workspaceId,
          readAdsView: candidate.readAdsView,
          readAnalyticsView: candidate.readAnalyticsView,
          store,
          utcDay,
        }),
      { concurrency: 4 },
    );

    let domainPaidCampaignsPurged = 0;
    let disconnectedAdAccountsScrubbed = 0;
    let leftoverAdTokensDeleted = 0;
    for (const summary of summaries) {
      domainPaidCampaignsPurged += summary.domainPaidCampaignsPurged;
      disconnectedAdAccountsScrubbed += summary.disconnectedAdAccountsScrubbed;
      leftoverAdTokensDeleted += summary.leftoverAdTokensDeleted;
    }

    return {
      disconnectedAdAccountsScrubbed,
      domainPaidCampaignsPurged,
      leftoverAdTokensDeleted,
    };
  });
