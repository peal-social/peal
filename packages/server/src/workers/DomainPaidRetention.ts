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
import { AuthService } from "../auth/AuthService.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import type { PostgresRetentionWorkspaces } from "../runtime/PostgresClusterRuntime.ts";
import { listPostgresRetentionWorkspaces } from "../runtime/PostgresClusterRuntime.ts";
import { discoverRetentionWorkspaces } from "./DomainAnalyticsRetention.ts";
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

/**
 * Re-checks whether an ad token now exists for `adAccountId` before purging a campaign snapshot,
 * preventing TOCTOU purges when an ad account connects after the sweep-level token snapshot ran.
 * Fails closed (`true`) on store error so a transient DB error never purges an active account.
 */
const hasLiveAdToken = (input: {
  readonly adAccountId: AdAccountId;
  readonly store: OperationalStore["Service"];
  readonly workspaceId: WorkspaceId;
}): Effect.Effect<boolean> =>
  input.store.getEncryptedToken(input.adAccountId).pipe(
    Effect.result,
    Effect.flatMap((result) => {
      if (Result.isFailure(result)) {
        const formatted = formatTaggedError(result.failure);

        return warnWorkerFailure({
          entityId: input.adAccountId,
          errorTag: formatted.errorTag,
          message: "Failed to re-check ad token before purging paid campaign snapshot",
          operation: "recheck_ad_token_for_domain_retention",
          reason: formatted.reason,
          worker: "scheduled-job-prune",
          workspaceId: input.workspaceId,
        }).pipe(Effect.as(true));
      }

      const token = result.success;

      return Effect.succeed(
        token !== null && token.accountKind === "ad" && token.workspaceId === input.workspaceId,
      );
    }),
  );

const purgeDisconnectedCampaignSnapshots = (input: {
  readonly activeTokenAccountIds: ReadonlySet<string>;
  readonly headers: Headers.Headers;
  readonly isDisconnected: (adAccountId: string) => boolean;
  readonly maybeCampaignSnapshots: Option.Option<(typeof AdCampaignSnapshot)["Service"]>;
  readonly paidCampaigns: Readonly<
    Record<string, { readonly adAccountId: AdAccountId; readonly campaignId: AdCampaignId }>
  >;
  readonly peal: (typeof PealApi.Client)["Service"];
  readonly store: OperationalStore["Service"];
  readonly workspaceId: WorkspaceId;
}): Effect.Effect<number> =>
  Effect.gen(function* () {
    if (Option.isNone(input.maybeCampaignSnapshots)) {
      return 0;
    }

    const campaignSnapshots = input.maybeCampaignSnapshots.value;
    let purgedCount = 0;
    for (const row of Object.values(input.paidCampaigns)) {
      const disconnectedInView = input.isDisconnected(row.adAccountId);
      if (!disconnectedInView && input.activeTokenAccountIds.has(row.adAccountId)) {
        continue;
      }

      if (!disconnectedInView) {
        const live = yield* hasLiveAdToken({
          adAccountId: row.adAccountId,
          store: input.store,
          workspaceId: input.workspaceId,
        });
        if (live) {
          continue;
        }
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

const pruneWorkspaceDomainPaidData = (input: {
  readonly headers: Headers.Headers;
  readonly maybeAdAccounts: Option.Option<(typeof AdAccount)["Service"]>;
  readonly maybeCampaignSnapshots: Option.Option<(typeof AdCampaignSnapshot)["Service"]>;
  readonly peal: (typeof PealApi.Client)["Service"];
  readonly rawWorkspaceId: string;
  readonly shouldReadAds: boolean;
  readonly shouldReadAnalytics: boolean;
  readonly store: OperationalStore["Service"];
  readonly tokenAccountIds: readonly string[];
  readonly utcDay: string;
}): Effect.Effect<DomainPaidRetentionSummary> =>
  Effect.gen(function* () {
    const decodedWs = decodeWorkspaceIdOption(input.rawWorkspaceId);
    if (Option.isNone(decodedWs)) {
      return EMPTY_PAID_RETENTION_SUMMARY;
    }

    const workspaceId = decodedWs.value;

    const [adsView, analyticsView] = yield* Effect.all(
      [
        input.shouldReadAds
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
        input.shouldReadAnalytics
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

    const isDisconnected = (adAccountId: string): boolean =>
      adsView?.accounts[adAccountId]?.status === "disconnected";

    const activeTokenAccountIds = new Set(input.tokenAccountIds);

    // Step 1: Repair disconnected accounts whose OAuth token deletion failed earlier so
    // `pruneAnalyticsSnapshots` (which runs next) also drops their `paid_ad` rows in this run.
    const leftoverAdTokensDeleted = yield* repairLeftoverAdTokens({
      activeTokenAccountIds,
      isDisconnected,
      store: input.store,
      tokenAccountIds: input.tokenAccountIds,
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
            store: input.store,
            workspaceId,
          })
        : 0;

    // Step 3: Scrub month spend totals, names, and external IDs from disconnected ad accounts.
    const disconnectedAdAccountsScrubbed =
      adsView !== null
        ? yield* scrubDisconnectedAdAccounts({
            accounts: adsView.accounts,
            headers: input.headers,
            maybeAdAccounts: input.maybeAdAccounts,
            peal: input.peal,
            utcDay: input.utcDay,
            workspaceId,
          })
        : 0;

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
  discovered?: PostgresRetentionWorkspaces,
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

    let adsSet: ReadonlySet<string> | undefined;
    let analyticsSet: ReadonlySet<string> | undefined;
    let workspaceIds: readonly string[];

    if (discovered !== undefined) {
      adsSet = new Set(discovered.adsWorkspaces);
      analyticsSet = new Set(discovered.analyticsWorkspaces);
      workspaceIds = Array.from(new Set([...adsSet, ...analyticsSet])).toSorted();
    } else if (Option.isSome(maybeSql)) {
      const fromPostgres = yield* listPostgresRetentionWorkspaces(maybeSql.value).pipe(
        orElseWarnWorkerFailure({
          fallback: () => ({
            adsWorkspaces: [] as readonly string[],
            analyticsWorkspaces: [] as readonly string[],
          }),
          message: "Failed to list retention workspaces from Postgres for domain paid retention",
          operation: "list_postgres_analytics_workspaces",
          worker: "scheduled-job-prune",
        }),
      );
      adsSet = new Set(fromPostgres.adsWorkspaces);
      analyticsSet = new Set(fromPostgres.analyticsWorkspaces);
      workspaceIds = Array.from(new Set([...adsSet, ...analyticsSet])).toSorted();
    } else {
      workspaceIds = yield* discoverRetentionWorkspaces(store, maybeSql);
    }

    if (workspaceIds.length === 0) {
      return EMPTY_PAID_RETENTION_SUMMARY;
    }

    // Fail closed: abort the entire sweep if batched ad-token discovery fails so a transient DB
    // error never mistakes active ad accounts for disconnected ones.
    const adTokenRefsResult = yield* store.listAllAdTokenAccountRefs.pipe(Effect.result);
    if (Result.isFailure(adTokenRefsResult)) {
      const formatted = formatTaggedError(adTokenRefsResult.failure);
      yield* warnWorkerFailure({
        errorTag: formatted.errorTag,
        message: "Failed to list workspace ad tokens during domain paid retention",
        operation: "list_ad_tokens_for_domain_retention",
        reason: formatted.reason,
        worker: "scheduled-job-prune",
      });

      return EMPTY_PAID_RETENTION_SUMMARY;
    }

    const tokenAccountIdsByWorkspace = new Map<string, string[]>();
    for (const ref of adTokenRefsResult.success) {
      const existing = tokenAccountIdsByWorkspace.get(ref.workspaceId);
      if (existing !== undefined) {
        existing.push(ref.accountRefId);
      } else {
        tokenAccountIdsByWorkspace.set(ref.workspaceId, [ref.accountRefId]);
      }
    }

    const utcDay = DateTime.formatIso(DateTime.makeUnsafe(nowMs)).slice(0, 10);

    const summaries = yield* Effect.forEach(
      workspaceIds,
      (rawWorkspaceId) =>
        pruneWorkspaceDomainPaidData({
          headers,
          maybeAdAccounts,
          maybeCampaignSnapshots,
          peal: maybePeal.value,
          rawWorkspaceId,
          shouldReadAds: adsSet === undefined || adsSet.has(rawWorkspaceId),
          shouldReadAnalytics: analyticsSet === undefined || analyticsSet.has(rawWorkspaceId),
          store,
          tokenAccountIds: tokenAccountIdsByWorkspace.get(rawWorkspaceId) ?? [],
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
