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
import type { AdTokenAccountRef } from "../db/OperationalStore.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import type { PostgresRetentionWorkspaces } from "../runtime/PostgresClusterRuntime.ts";
import {
  discoverPostgresRetentionWorkspaces,
  discoverRetentionWorkspacesDetailed,
} from "./DomainAnalyticsRetention.ts";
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
  readonly ok: boolean;
}

const EMPTY_PAID_RETENTION_SUMMARY: DomainPaidRetentionSummary = {
  disconnectedAdAccountsScrubbed: 0,
  domainPaidCampaignsPurged: 0,
  leftoverAdTokensDeleted: 0,
  ok: true,
};

const FAILED_PAID_RETENTION_SUMMARY: DomainPaidRetentionSummary = {
  disconnectedAdAccountsScrubbed: 0,
  domainPaidCampaignsPurged: 0,
  leftoverAdTokensDeleted: 0,
  ok: false,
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
}): Effect.Effect<{ readonly ok: boolean; readonly scrubbed: number }> =>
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
      Effect.map((receipt) => ({ ok: true, scrubbed: receipt.changed > 0 ? 1 : 0 })),
      orElseWarnWorkerFailure({
        entityId: input.adAccountId,
        fallback: () => ({ ok: false, scrubbed: 0 }),
        message: "Failed to scrub disconnected AdAccount history in domain log",
        operation: "scrub_disconnected_ad_account",
        worker: "scheduled-job-prune",
        workspaceId: input.workspaceId,
      }),
      isolateWorkerItemDefect({
        entityId: input.adAccountId,
        fallback: () => ({ ok: false, scrubbed: 0 }),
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
  input.store
    .deleteEncryptedToken({ workspaceId: input.workspaceId, accountRefId: input.accountRefId })
    .pipe(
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
        message:
          "Unexpected defect while deleting leftover OAuth token for disconnected ad account",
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
}): Effect.Effect<{ readonly deletedCount: number; readonly ok: boolean }> =>
  Effect.gen(function* () {
    let deletedCount = 0;
    let ok = true;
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
      } else {
        ok = false;
      }
    }

    return { deletedCount, ok };
  });

/**
 * Re-checks whether an ad token now exists for `adAccountId` before purging a campaign snapshot,
 * preventing TOCTOU purges when an ad account connects after the sweep-level token snapshot ran.
 * Fails closed (`live: true, ok: false`) on store error so a transient DB error never purges an
 * active account and never lets Meta data deletion mark pending purges complete prematurely.
 */
const hasLiveAdToken = (input: {
  readonly adAccountId: AdAccountId;
  readonly store: OperationalStore["Service"];
  readonly workspaceId: WorkspaceId;
}): Effect.Effect<{ readonly live: boolean; readonly ok: boolean }> =>
  Effect.gen(function* () {
    const result = yield* input.store.getEncryptedToken(input.adAccountId).pipe(Effect.result);
    if (Result.isFailure(result)) {
      const formatted = formatTaggedError(result.failure);
      yield* warnWorkerFailure({
        entityId: input.adAccountId,
        errorTag: formatted.errorTag,
        message: "Failed to re-check ad token before purging paid campaign snapshot",
        operation: "recheck_ad_token_for_domain_retention",
        reason: formatted.reason,
        worker: "scheduled-job-prune",
        workspaceId: input.workspaceId,
      });

      return { live: true, ok: false };
    }

    const token = result.success;

    return {
      live: token !== null && token.accountKind === "ad" && token.workspaceId === input.workspaceId,
      ok: true,
    };
  });

const purgeCampaignSnapshotIfDisconnected = (input: {
  readonly activeTokenAccountIds: ReadonlySet<string>;
  readonly campaignSnapshots: (typeof AdCampaignSnapshot)["Service"];
  readonly headers: Headers.Headers;
  readonly isDisconnected: (adAccountId: string) => boolean;
  readonly peal: (typeof PealApi.Client)["Service"];
  readonly row: { readonly adAccountId: AdAccountId; readonly campaignId: AdCampaignId };
  readonly store: OperationalStore["Service"];
  readonly workspaceId: WorkspaceId;
}): Effect.Effect<{ readonly ok: boolean; readonly purged: boolean }> =>
  Effect.gen(function* () {
    const disconnectedInView = input.isDisconnected(input.row.adAccountId);
    if (!disconnectedInView && input.activeTokenAccountIds.has(input.row.adAccountId)) {
      return { ok: true, purged: false };
    }

    if (!disconnectedInView) {
      const recheck = yield* hasLiveAdToken({
        adAccountId: input.row.adAccountId,
        store: input.store,
        workspaceId: input.workspaceId,
      });
      if (recheck.live) {
        return { ok: recheck.ok, purged: false };
      }
    }

    const purged = yield* purgePaidCampaignSnapshot({
      adAccountId: input.row.adAccountId,
      campaignId: input.row.campaignId,
      campaignSnapshots: input.campaignSnapshots,
      headers: input.headers,
      key: adCampaignSnapshotKey(input.workspaceId, {
        adAccountId: input.row.adAccountId,
        campaignId: input.row.campaignId,
      }),
      peal: input.peal,
      workspaceId: input.workspaceId,
    });

    return { ok: purged, purged };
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
  readonly store: OperationalStore["Service"];
  readonly workspaceId: WorkspaceId;
}): Effect.Effect<{ readonly ok: boolean; readonly purgedCount: number }> =>
  Effect.gen(function* () {
    if (Option.isNone(input.maybeCampaignSnapshots)) {
      return { ok: true, purgedCount: 0 };
    }

    let purgedCount = 0;
    let ok = true;
    for (const row of Object.values(input.paidCampaigns)) {
      const outcome = yield* purgeCampaignSnapshotIfDisconnected({
        activeTokenAccountIds: input.activeTokenAccountIds,
        campaignSnapshots: input.maybeCampaignSnapshots.value,
        headers: input.headers,
        isDisconnected: input.isDisconnected,
        peal: input.peal,
        row,
        store: input.store,
        workspaceId: input.workspaceId,
      });
      purgedCount += outcome.purged ? 1 : 0;
      ok = ok && outcome.ok;
    }

    return { ok, purgedCount };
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
}): Effect.Effect<{ readonly ok: boolean; readonly scrubbedCount: number }> =>
  Effect.gen(function* () {
    if (Option.isNone(input.maybeAdAccounts)) {
      return { ok: true, scrubbedCount: 0 };
    }

    const adAccounts = input.maybeAdAccounts.value;
    const dailyRewriteId = `scrub_disconnected:${input.utcDay}`;
    const disconnected = Object.entries(input.accounts).filter(
      ([, account]) => account.status === "disconnected",
    );
    let scrubbedCount = 0;
    let ok = true;

    for (const [rawAdAccountId, account] of disconnected) {
      const decodedAccountId = decodeAdAccountIdOption(rawAdAccountId);
      if (Option.isNone(decodedAccountId)) {
        continue;
      }

      // Only rate-limit receipts with the daily key once the view already looks scrubbed;
      // an account that still shows spend or a real name (e.g. reconnected and disconnected
      // again on the same UTC day) must always scrub immediately.
      const result = yield* scrubDisconnectedAdAccount({
        adAccountId: decodedAccountId.value,
        adAccounts,
        headers: input.headers,
        peal: input.peal,
        ...(isCleanedUpAdAccount(account) ? { rewriteId: dailyRewriteId } : {}),
        workspaceId: input.workspaceId,
      });
      scrubbedCount += result.scrubbed;
      if (!result.ok) {
        ok = false;
      }
    }

    return { ok, scrubbedCount };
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

    const [adsResult, analyticsResult] = yield* Effect.all(
      [
        input.shouldReadAds
          ? input.peal.WorkspaceAds.get(workspaceId, { headers: input.headers }).pipe(
              Effect.map((view) => ({ ok: true, view })),
              orElseWarnWorkerFailure({
                fallback: () => ({ ok: false, view: null }),
                message: "Failed to read WorkspaceAds during domain paid retention",
                operation: "read_workspace_ads_for_retention",
                worker: "scheduled-job-prune",
                workspaceId,
              }),
            )
          : Effect.succeed({ ok: true, view: null }),
        input.shouldReadAnalytics
          ? input.peal.WorkspaceAnalytics.get(workspaceId, { headers: input.headers }).pipe(
              Effect.map((view) => ({ ok: true, view })),
              orElseWarnWorkerFailure({
                fallback: () => ({ ok: false, view: null }),
                message: "Failed to read WorkspaceAnalytics during domain paid retention",
                operation: "read_workspace_analytics_for_paid_retention",
                worker: "scheduled-job-prune",
                workspaceId,
              }),
            )
          : Effect.succeed({ ok: true, view: null }),
      ],
      { concurrency: 2 },
    );

    const adsView = adsResult.view;
    const analyticsView = analyticsResult.view;
    const isDisconnected = (adAccountId: string): boolean =>
      adsView?.accounts[adAccountId]?.status === "disconnected";

    const activeTokenAccountIds = new Set(input.tokenAccountIds);

    // Step 1: Repair disconnected accounts whose OAuth token deletion failed earlier so
    // `pruneAnalyticsSnapshots` (which runs next) also drops their `paid_ad` rows in this run.
    const leftoverResult = yield* repairLeftoverAdTokens({
      activeTokenAccountIds,
      isDisconnected,
      store: input.store,
      tokenAccountIds: input.tokenAccountIds,
      workspaceId,
    });

    // Step 2: Purge paid campaign snapshots whose ad account has no token or is disconnected.
    const purgeResult =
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
        : { ok: true, purgedCount: 0 };

    // Step 3: Scrub month spend totals, names, and external IDs from disconnected ad accounts.
    const scrubResult =
      adsView !== null
        ? yield* scrubDisconnectedAdAccounts({
            accounts: adsView.accounts,
            headers: input.headers,
            maybeAdAccounts: input.maybeAdAccounts,
            peal: input.peal,
            utcDay: input.utcDay,
            workspaceId,
          })
        : { ok: true, scrubbedCount: 0 };

    return {
      disconnectedAdAccountsScrubbed: scrubResult.scrubbedCount,
      domainPaidCampaignsPurged: purgeResult.purgedCount,
      leftoverAdTokensDeleted: leftoverResult.deletedCount,
      ok:
        adsResult.ok && analyticsResult.ok && leftoverResult.ok && purgeResult.ok && scrubResult.ok,
    };
  }).pipe(
    isolateWorkerItemDefect({
      fallback: () => FAILED_PAID_RETENTION_SUMMARY,
      message: "Unexpected defect while pruning domain paid data for workspace",
      operation: "prune_domain_paid_data",
      worker: "scheduled-job-prune",
      workspaceId: input.rawWorkspaceId,
    }),
  );

interface PaidRetentionTargets {
  readonly adsSet: ReadonlySet<string> | undefined;
  readonly analyticsSet: ReadonlySet<string> | undefined;
  readonly ok: boolean;
  readonly workspaceIds: readonly string[];
}

const targetsFromPostgresWorkspaces = (
  workspaces: PostgresRetentionWorkspaces,
  ok: boolean,
): PaidRetentionTargets => {
  const adsSet = new Set(workspaces.adsWorkspaces);
  const analyticsSet = new Set(workspaces.analyticsWorkspaces);

  return {
    adsSet,
    analyticsSet,
    ok,
    workspaceIds: Array.from(new Set([...adsSet, ...analyticsSet])).toSorted(),
  };
};

const resolvePaidRetentionTargets = (
  store: OperationalStore["Service"],
  maybeSql: Option.Option<SqlClient>,
  discovered?: PostgresRetentionWorkspaces,
): Effect.Effect<PaidRetentionTargets> => {
  if (discovered !== undefined) {
    return Effect.succeed(targetsFromPostgresWorkspaces(discovered, true));
  }

  if (Option.isSome(maybeSql)) {
    return discoverPostgresRetentionWorkspaces(maybeSql.value).pipe(
      Effect.map(({ ok, workspaces }) => targetsFromPostgresWorkspaces(workspaces, ok)),
    );
  }

  return discoverRetentionWorkspacesDetailed(store, maybeSql).pipe(
    Effect.map((discovery) => ({
      adsSet: undefined,
      analyticsSet: undefined,
      ok: discovery.ok,
      workspaceIds: discovery.workspaceIds,
    })),
  );
};

const groupAdTokensByWorkspace = (
  refs: readonly AdTokenAccountRef[],
): ReadonlyMap<string, readonly string[]> => {
  const grouped = new Map<string, string[]>();
  for (const ref of refs) {
    const existing = grouped.get(ref.workspaceId);
    if (existing !== undefined) {
      existing.push(ref.accountRefId);
    } else {
      grouped.set(ref.workspaceId, [ref.accountRefId]);
    }
  }

  return grouped;
};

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
    const targets = yield* resolvePaidRetentionTargets(store, maybeSql, discovered);

    if (targets.workspaceIds.length === 0) {
      return {
        disconnectedAdAccountsScrubbed: 0,
        domainPaidCampaignsPurged: 0,
        leftoverAdTokensDeleted: 0,
        ok: targets.ok,
      };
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

      return FAILED_PAID_RETENTION_SUMMARY;
    }

    const tokenAccountIdsByWorkspace = groupAdTokensByWorkspace(adTokenRefsResult.success);
    const utcDay = DateTime.formatIso(DateTime.makeUnsafe(nowMs)).slice(0, 10);

    const summaries = yield* Effect.forEach(
      targets.workspaceIds,
      (rawWorkspaceId) =>
        pruneWorkspaceDomainPaidData({
          headers,
          maybeAdAccounts,
          maybeCampaignSnapshots,
          peal: maybePeal.value,
          rawWorkspaceId,
          shouldReadAds: targets.adsSet === undefined || targets.adsSet.has(rawWorkspaceId),
          shouldReadAnalytics:
            targets.analyticsSet === undefined || targets.analyticsSet.has(rawWorkspaceId),
          store,
          tokenAccountIds: tokenAccountIdsByWorkspace.get(rawWorkspaceId) ?? [],
          utcDay,
        }),
      { concurrency: 4 },
    );

    let domainPaidCampaignsPurged = 0;
    let disconnectedAdAccountsScrubbed = 0;
    let leftoverAdTokensDeleted = 0;
    let ok = targets.ok;
    for (const summary of summaries) {
      domainPaidCampaignsPurged += summary.domainPaidCampaignsPurged;
      disconnectedAdAccountsScrubbed += summary.disconnectedAdAccountsScrubbed;
      leftoverAdTokensDeleted += summary.leftoverAdTokensDeleted;
      if (!summary.ok) {
        ok = false;
      }
    }

    return {
      disconnectedAdAccountsScrubbed,
      domainPaidCampaignsPurged,
      leftoverAdTokensDeleted,
      ok,
    };
  });
