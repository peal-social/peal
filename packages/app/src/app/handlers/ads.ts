import { describeAdChange } from "@peal/shared/Ads";
import { formatMinorCurrency } from "@peal/ui/app";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { Command } from "effect/ui";
import { resolveProposalBlocker } from "../../features/ads/AdProposalCheck.ts";
import { validateAdAccountCapDrafts } from "../../features/ads/AdsView.ts";
import {
  boostAccountOf,
  emptyBoostDraft,
  evaluateBoostDraft,
} from "../../features/ads/BoostDraft.ts";
import { ANALYTICS_PAGE_SIZE, buildOrganicCsv } from "../../features/analytics/AnalyticsView.ts";
import { boostBlockerOf } from "../../state/BoostTargets.ts";
import { workspaceAddressOf } from "../../state/WorkspaceAddress.ts";
import type {
  SampleChangeProposal,
  SampleWorkspace,
  WorkspaceSnapshot,
} from "../../state/WorkspaceData.ts";
import { captureAppEvent } from "../../telemetry/PostHogClient.ts";
import {
  ApproveAdChangeCommand,
  ConfigureAdAccountWritesCommand,
  ConfigureXGuardrailCommand,
  DisconnectAdAccountCommand,
  ProposeAdChangeCommand,
  RejectAdChangeCommand,
  ResolveAdChangeOutcomeCommand,
  RollbackAdChangeCommand,
} from "../AppCommands.ts";
import {
  activeWorkspaceOf,
  appendToast,
  AppNavigation,
  updateActiveWorkspace,
} from "../AppHelpers.ts";
import type { AppMsg, AppUpdate } from "./shared.ts";
import { isLiveMutating, mapRemoteAction, triggerCsvBlobDownload } from "./shared.ts";

type ValidatedAdAccountCapsResult =
  | {
      readonly description?: string;
      readonly ok: false;
      readonly title: string;
    }
  | {
      readonly dailyBudgetCapCents: number;
      readonly monthlySpendCeilingCents: number;
      readonly ok: true;
    };

const extractCapDraftError = (
  validation: ReturnType<typeof validateAdAccountCapDrafts>,
): string | null => {
  if (!validation.valid || validation.dailyResult === null || validation.monthlyResult === null) {
    return validation.dailyError ?? validation.monthlyError ?? "Check the caps";
  }

  return null;
};

const extractCapParseError = (
  dailyResult: NonNullable<ReturnType<typeof validateAdAccountCapDrafts>["dailyResult"]>,
  monthlyResult: NonNullable<ReturnType<typeof validateAdAccountCapDrafts>["monthlyResult"]>,
): string | null => {
  if (!dailyResult.ok) {
    return dailyResult.error;
  }

  if (!monthlyResult.ok) {
    return monthlyResult.error;
  }

  return null;
};

const resolveValidatedAdAccountCaps = (
  account: SampleWorkspace["adAccounts"][number],
  {
    dailyDraft,
    monthlyDraft,
  }: { readonly dailyDraft: string | undefined; readonly monthlyDraft: string | undefined },
): ValidatedAdAccountCapsResult => {
  if (account.currency === null) {
    return {
      description: "Reconnect this ad account, then set its caps.",
      ok: false,
      title: "Currency unknown",
    };
  }

  const validation = validateAdAccountCapDrafts(account, { dailyDraft, monthlyDraft });
  const { dailyResult, monthlyResult } = validation;
  const draftError = extractCapDraftError(validation);
  if (draftError !== null || dailyResult === null || monthlyResult === null) {
    return {
      description:
        "Both amounts must be 0 or more, and the max daily budget can't be above the monthly ceiling.",
      ok: false,
      title: draftError ?? "Check the caps",
    };
  }

  return parseMinorUnitCaps(dailyResult, monthlyResult);
};

const parseMinorUnitCaps = (
  dailyResult: NonNullable<ReturnType<typeof validateAdAccountCapDrafts>["dailyResult"]>,
  monthlyResult: NonNullable<ReturnType<typeof validateAdAccountCapDrafts>["monthlyResult"]>,
): ValidatedAdAccountCapsResult => {
  const parseError = extractCapParseError(dailyResult, monthlyResult);
  if (parseError !== null || !dailyResult.ok || !monthlyResult.ok) {
    return { ok: false, title: parseError ?? "Check the caps" };
  }

  return {
    dailyBudgetCapCents: dailyResult.minorUnits,
    monthlySpendCeilingCents: monthlyResult.minorUnits,
    ok: true,
  };
};

const applyUpdatedAdAccountCaps = (
  $: AppUpdate<"SavedAdAccountCaps">,
  {
    account,
    dailyBudgetCapCents,
    monthlySpendCeilingCents,
    workspaceId,
  }: {
    readonly account: SampleWorkspace["adAccounts"][number];
    readonly dailyBudgetCapCents: number;
    readonly monthlySpendCeilingCents: number;
    readonly workspaceId: string;
  },
) => {
  const seq = $.model.nextSeq;
  const { [account.id]: _clearedDaily, ...remainingDailyCapDrafts } = $.model.adDailyCapDrafts;
  const { [account.id]: _clearedMonthly, ...remainingMonthlyCeilingDrafts } =
    $.model.adMonthlyCeilingDrafts;

  const next = $.evolve({
    adDailyCapDrafts: remainingDailyCapDrafts,
    adMonthlyCeilingDrafts: remainingMonthlyCeilingDrafts,
    nextSeq: seq + 1,
    snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
      ...workspace,
      adAccounts: workspace.adAccounts.map((item) =>
        item.id === account.id ? { ...item, dailyBudgetCapCents, monthlySpendCeilingCents } : item,
      ),
    })),
    toasts: appendToast($.model.toasts, seq, "Caps saved", "success"),
  });

  if (isLiveMutating($.model)) {
    return next.run(
      ConfigureAdAccountWritesCommand.make({
        adAccountId: account.id,
        dailyBudgetCapCents,
        enableWrites: account.status === "writesApproved",
        monthlySpendCeilingCents,
        workspaceId,
      }).pipe(Command.map((result) => mapRemoteAction(result))),
    );
  }

  return next;
};

/** Changes a proposal on the spot, where no server answers for it. */
const updateProposal = (
  snapshot: WorkspaceSnapshot,
  proposalId: string,
  change: Partial<Pick<SampleChangeProposal, "status" | "verificationNote">>,
): WorkspaceSnapshot =>
  updateActiveWorkspace(snapshot, (workspace) => ({
    ...workspace,
    changeProposals: workspace.changeProposals.map((proposal) =>
      proposal.id === proposalId ? { ...proposal, ...change } : proposal,
    ),
  }));

export const adsHandlers = {
  ApprovedAdProposal: (
    $: AppUpdate<"ApprovedAdProposal">,
    { proposalId }: AppMsg<"ApprovedAdProposal">,
  ) => {
    const workspace = activeWorkspaceOf($.model.snapshot);
    const target = workspace.changeProposals.find((proposal) => proposal.id === proposalId);

    if (target === undefined || target.status !== "pendingApproval") {
      return $.model;
    }

    const account = workspace.adAccounts.find((item) => item.id === target.adAccountId);
    const seq = $.model.nextSeq;
    const blocker = resolveProposalBlocker(target, account);

    if (blocker !== null || account === undefined) {
      return $.evolve({
        nextSeq: seq + 1,
        toasts: appendToast(
          $.model.toasts,
          seq,
          blocker?.title ?? "Ad account not connected",
          "warning",
          blocker?.body,
        ),
      });
    }

    captureAppEvent("ad_change_approved", { proposalId });

    if (isLiveMutating($.model)) {
      return $.evolve({ nextSeq: seq + 1 }).run(
        ApproveAdChangeCommand.make({
          adAccountId: account.id,
          expectedDailyBudgetCents: target.proposedDailyBudgetCents,
          proposalId,
          workspaceId: workspace.id,
        }).pipe(Command.map((result) => mapRemoteAction(result, "Change approved"))),
      );
    }

    return $.evolve({
      nextSeq: seq + 1,
      snapshot: updateProposal($.model.snapshot, proposalId, {
        status: "verified" as const,
        verificationNote: "The ad network confirmed the change.",
      }),
      toasts: appendToast($.model.toasts, seq, "Change approved and live", "success"),
    });
  },

  ChangedAdAccountDailyCap: (
    $: AppUpdate<"ChangedAdAccountDailyCap">,
    { accountId, dollars }: AppMsg<"ChangedAdAccountDailyCap">,
  ) =>
    $.evolve({
      adDailyCapDrafts: { ...$.model.adDailyCapDrafts, [accountId]: dollars },
    }),

  ChangedAdAccountMonthlyCeiling: (
    $: AppUpdate<"ChangedAdAccountMonthlyCeiling">,
    { accountId, dollars }: AppMsg<"ChangedAdAccountMonthlyCeiling">,
  ) =>
    $.evolve({
      adMonthlyCeilingDrafts: { ...$.model.adMonthlyCeilingDrafts, [accountId]: dollars },
    }),

  ChangedAdsMetric: ($: AppUpdate<"ChangedAdsMetric">, { metric }: AppMsg<"ChangedAdsMetric">) =>
    $.evolve({ adsMetric: metric, hoveredChartIndex: null }),

  ChangedAdsTab: ($: AppUpdate<"ChangedAdsTab">, { tab }: AppMsg<"ChangedAdsTab">) =>
    $.evolve({ adsTab: tab }),

  ChangedAnalyticsMetric: (
    $: AppUpdate<"ChangedAnalyticsMetric">,
    { metric }: AppMsg<"ChangedAnalyticsMetric">,
  ) => $.evolve({ analyticsMetric: metric, hoveredChartIndex: null }),

  ChangedAnalyticsOriginFilter: (
    $: AppUpdate<"ChangedAnalyticsOriginFilter">,
    { filter }: AppMsg<"ChangedAnalyticsOriginFilter">,
  ) =>
    $.evolve({
      analyticsOriginFilter: filter,
      analyticsVisibleCount: ANALYTICS_PAGE_SIZE,
    }),

  LoadedMoreAnalyticsRows: ($: AppUpdate<"LoadedMoreAnalyticsRows">) =>
    $.evolve({
      analyticsVisibleCount: $.model.analyticsVisibleCount + ANALYTICS_PAGE_SIZE,
    }),

  ChangedBoostDraft: (
    $: AppUpdate<"ChangedBoostDraft">,
    { field, value }: AppMsg<"ChangedBoostDraft">,
  ) => $.evolve({ boostDraft: { ...$.model.boostDraft, [field]: value } }),

  ChangedChartRange: ($: AppUpdate<"ChangedChartRange">, { range }: AppMsg<"ChangedChartRange">) =>
    $.evolve({ chartRange: range, hoveredChartIndex: null }),

  ChangedXBillingMode: (
    $: AppUpdate<"ChangedXBillingMode">,
    { mode }: AppMsg<"ChangedXBillingMode">,
  ) => {
    const seq = $.model.nextSeq;
    const workspace = activeWorkspaceOf($.model.snapshot);
    const isCloud = $.model.serverBillingEnabled ?? workspace.planTier !== "selfHosted";

    // The server rejects `byoApp` without saved credentials. Saving them turns the mode on.
    if (
      mode === "byoApp" &&
      isLiveMutating($.model) &&
      isCloud &&
      workspace.byoXAppConfigured !== true
    ) {
      return $.evolve({
        nextSeq: seq + 1,
        toasts: appendToast(
          $.model.toasts,
          seq,
          "Save your X app's Client ID and Client Secret first",
          "info",
        ),
      });
    }

    const next = $.evolve({
      nextSeq: seq + 1,
      snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
        ...workspace,
        xBillingMode: mode,
      })),
      toasts: appendToast($.model.toasts, seq, "X app changed", "success"),
    });

    if (isLiveMutating($.model)) {
      return next.run(
        ConfigureXGuardrailCommand.make({
          mode,
          monthlyCapCents: workspace.xMonthlyCapCents,
          workspaceId: workspace.id,
        }).pipe(Command.map((result) => mapRemoteAction(result))),
      );
    }

    return next;
  },

  CreatedBoostProposal: (
    $: AppUpdate<"CreatedBoostProposal">,
    { postId }: AppMsg<"CreatedBoostProposal">,
  ) => {
    const workspace = activeWorkspaceOf($.model.snapshot);
    const post = workspace.posts.find((item) => item.id === postId);

    if (post === undefined) {
      return $.evolve({ boostPostId: null });
    }

    const seq = $.model.nextSeq;
    const metaAccount = boostAccountOf(workspace);

    if (metaAccount === undefined) {
      return $.evolve({
        adsTab: "accounts" as const,
        nextSeq: seq + 1,
        toasts: appendToast(
          $.model.toasts,
          seq,
          "Connect a Meta Ads account first",
          "warning",
          "You need one to boost a post. Connect it under Accounts.",
        ),
      });
    }

    const { currency } = metaAccount;
    if (currency === null) {
      return $.evolve({
        adsTab: "accounts" as const,
        boostPostId: null,
        nextSeq: seq + 1,
        toasts: appendToast(
          $.model.toasts,
          seq,
          "Currency unknown",
          "warning",
          "Reconnect your Meta Ads account under Accounts, then boost the post.",
        ),
      });
    }

    const { maybePlan } = evaluateBoostDraft($.model.boostDraft, {
      account: { ...metaAccount, currency },
      nowMs: Effect.runSync(Clock.currentTimeMillis),
      post,
    });
    if (Option.isNone(maybePlan)) {
      return $.evolve({
        nextSeq: seq + 1,
        toasts: appendToast(
          $.model.toasts,
          seq,
          "Check the boost",
          "warning",
          boostBlockerOf(post.publishedMetaTargets) ?? "Some of the details need fixing.",
        ),
      });
    }

    const { dailyBudgetCents, spec, specJson, targetRef } = maybePlan.value;
    const dailyBudgetLabel = `${formatMinorCurrency(dailyBudgetCents, currency)}/day`;
    const days = spec.durationDays === 1 ? "1 day" : `${String(spec.durationDays)} days`;
    const change = {
      adAccountId: metaAccount.id,
      campaignId: null,
      currentValue: "None",
      // A boost starts paused, so nothing is spent until an owner resumes it.
      estimatedDailySpendDeltaCents: 0,
      field: "boostDailyBudgetUsd",
      kind: "boostOrganicPost" as const,
      linkedPostId: post.id,
      network: "meta" as const,
      proposedDailyBudgetCents: dailyBudgetCents,
      proposedValue: spec.campaignName,
      rationale: `Boost "${post.title}" at ${dailyBudgetLabel} for ${days}.`,
      targetRef,
    };
    const closed = {
      adsTab: "queue" as const,
      boostDraft: emptyBoostDraft,
      boostPostId: null,
      nextSeq: seq + 1,
    };

    captureAppEvent("ad_change_proposed", { kind: "boostPost" });

    if (isLiveMutating($.model)) {
      return $.evolve(closed).run(
        ProposeAdChangeCommand.make({ ...change, specJson, workspaceId: workspace.id }).pipe(
          Command.map((result) => mapRemoteAction(result, "Boost sent for approval")),
        ),
      );
    }

    const proposal: SampleChangeProposal = {
      ...change,
      ...describeAdChange({ ...change, currency, specJson }),
      id: `prop_boost_${String(seq)}`,
      proposedByKind: "member",
      proposedByLabel: `${$.model.snapshot.account.name} (Owner)`,
      status: "pendingApproval",
      verificationNote: null,
    };

    return $.evolve({
      ...closed,
      snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
        ...workspace,
        changeProposals: [proposal, ...workspace.changeProposals],
      })),
      toasts: appendToast($.model.toasts, seq, "Boost sent for approval", "info"),
    });
  },

  DisconnectedAdAccount: (
    $: AppUpdate<"DisconnectedAdAccount">,
    { accountId }: AppMsg<"DisconnectedAdAccount">,
  ) => {
    const seq = $.model.nextSeq;
    const workspace = activeWorkspaceOf($.model.snapshot);

    const next = $.evolve({
      nextSeq: seq + 1,
      snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
        ...workspace,
        adAccounts: workspace.adAccounts.filter((account) => account.id !== accountId),
      })),
      toasts: appendToast($.model.toasts, seq, "Ad account disconnected", "info"),
    });

    if (isLiveMutating($.model)) {
      return next.run(
        DisconnectAdAccountCommand.make({
          adAccountId: accountId,
          workspaceId: workspace.id,
        }).pipe(Command.map((result) => mapRemoteAction(result))),
      );
    }

    return next;
  },

  DismissedBoostPrompt: ($: AppUpdate<"DismissedBoostPrompt">) =>
    $.evolve({ boostDraft: emptyBoostDraft, boostPostId: null }),

  DownloadedAnalyticsCsv: ($: AppUpdate<"DownloadedAnalyticsCsv">) => {
    const workspace = activeWorkspaceOf($.model.snapshot);
    const rows =
      $.model.analyticsOriginFilter === "all"
        ? workspace.organicMetrics
        : workspace.organicMetrics.filter((row) => row.origin === $.model.analyticsOriginFilter);
    triggerCsvBlobDownload(
      buildOrganicCsv(rows),
      `peal-organic-${workspace.slug || "analytics"}.csv`,
    );
    const seq = $.model.nextSeq;

    return $.evolve({
      nextSeq: seq + 1,
      toasts: appendToast($.model.toasts, seq, "CSV downloaded", "success"),
    });
  },

  HoveredChartPoint: ($: AppUpdate<"HoveredChartPoint">, { index }: AppMsg<"HoveredChartPoint">) =>
    $.evolve({ hoveredChartIndex: index }),

  OpenedBoostForPost: (
    $: AppUpdate<"OpenedBoostForPost">,
    { postId }: AppMsg<"OpenedBoostForPost">,
  ) => {
    const workspace = activeWorkspaceOf($.model.snapshot);

    return $.evolve({
      adsTab: "overview" as const,
      boostDraft: emptyBoostDraft,
      boostPostId: postId,
      commandPaletteOpen: false,
      openRowMenuId: null,
    }).run(
      AppNavigation.Ads.push({
        params: { workspace: workspaceAddressOf($.model.snapshot, workspace) },
      }).pipe(Command.asNoop),
    );
  },

  RejectedAdProposal: (
    $: AppUpdate<"RejectedAdProposal">,
    { proposalId }: AppMsg<"RejectedAdProposal">,
  ) => {
    const seq = $.model.nextSeq;
    const workspace = activeWorkspaceOf($.model.snapshot);

    const next = $.evolve({
      nextSeq: seq + 1,
      snapshot: updateProposal($.model.snapshot, proposalId, { status: "rejected" as const }),
      toasts: appendToast($.model.toasts, seq, "Change rejected", "info"),
    });

    if (isLiveMutating($.model)) {
      return next.run(
        RejectAdChangeCommand.make({
          proposalId,
          reason: "Rejected by an owner",
          workspaceId: workspace.id,
        }).pipe(Command.map((result) => mapRemoteAction(result))),
      );
    }

    return next;
  },

  ResolvedAdOutcome: (
    $: AppUpdate<"ResolvedAdOutcome">,
    { outcome, proposalId }: AppMsg<"ResolvedAdOutcome">,
  ) => {
    const seq = $.model.nextSeq;
    const workspace = activeWorkspaceOf($.model.snapshot);
    const target = workspace.changeProposals.find((proposal) => proposal.id === proposalId);
    if (target?.status !== "outcomeUnknown") {
      return $.model;
    }

    const successTitle =
      outcome === "applied" ? "Change marked as applied" : "Change marked as not applied";
    if (isLiveMutating($.model)) {
      return $.evolve({ nextSeq: seq + 1 }).run(
        ResolveAdChangeOutcomeCommand.make({
          outcome,
          proposalId,
          workspaceId: workspace.id,
        }).pipe(Command.map((result) => mapRemoteAction(result, successTitle))),
      );
    }

    const status = outcome === "applied" ? ("verified" as const) : ("failed" as const);

    return $.evolve({
      nextSeq: seq + 1,
      snapshot: updateProposal($.model.snapshot, proposalId, { status }),
      toasts: appendToast($.model.toasts, seq, successTitle, "info"),
    });
  },

  ResolvedAnalyticsTrend: (
    $: AppUpdate<"ResolvedAnalyticsTrend">,
    { outcome, request }: AppMsg<"ResolvedAnalyticsTrend">,
  ) => $.evolve({ analyticsTrend: { outcome, request }, hoveredChartIndex: null }),

  RetriedAnalyticsTrend: ($: AppUpdate<"RetriedAnalyticsTrend">) =>
    $.evolve({ trendAttempt: $.model.trendAttempt + 1 }),

  RolledBackAdProposal: (
    $: AppUpdate<"RolledBackAdProposal">,
    { proposalId }: AppMsg<"RolledBackAdProposal">,
  ) => {
    captureAppEvent("ad_change_rolled_back", { proposalId });
    const seq = $.model.nextSeq;
    const workspace = activeWorkspaceOf($.model.snapshot);
    const target = workspace.changeProposals.find((proposal) => proposal.id === proposalId);

    // The server may refuse, so nothing says "rolled back" before it has answered.
    if (isLiveMutating($.model)) {
      return target === undefined
        ? $.model
        : $.evolve({ nextSeq: seq + 1 }).run(
            RollbackAdChangeCommand.make({
              adAccountId: target.adAccountId,
              proposalId,
              workspaceId: workspace.id,
            }).pipe(Command.map((result) => mapRemoteAction(result, "Rollback started"))),
          );
    }

    return $.evolve({
      nextSeq: seq + 1,
      snapshot: updateProposal($.model.snapshot, proposalId, {
        status: "rolledBack" as const,
        verificationNote: "The campaign is back to how it was before the change.",
      }),
      toasts: appendToast($.model.toasts, seq, "Change rolled back", "info"),
    });
  },

  SavedAdAccountCaps: (
    $: AppUpdate<"SavedAdAccountCaps">,
    { accountId }: AppMsg<"SavedAdAccountCaps">,
  ) => {
    const workspace = activeWorkspaceOf($.model.snapshot);
    const account = workspace.adAccounts.find((item) => item.id === accountId);
    if (account === undefined) {
      return $.model;
    }

    const resolved = resolveValidatedAdAccountCaps(account, {
      dailyDraft: $.model.adDailyCapDrafts[accountId],
      monthlyDraft: $.model.adMonthlyCeilingDrafts[accountId],
    });
    if (!resolved.ok) {
      const seq = $.model.nextSeq;

      return $.evolve({
        nextSeq: seq + 1,
        toasts: appendToast($.model.toasts, seq, resolved.title, "warning", resolved.description),
      });
    }

    return applyUpdatedAdAccountCaps($, {
      account,
      dailyBudgetCapCents: resolved.dailyBudgetCapCents,
      monthlySpendCeilingCents: resolved.monthlySpendCeilingCents,
      workspaceId: workspace.id,
    });
  },

  ToggledAdAccountWrites: (
    $: AppUpdate<"ToggledAdAccountWrites">,
    { accountId, enableWrites }: AppMsg<"ToggledAdAccountWrites">,
  ) => {
    const seq = $.model.nextSeq;
    const workspace = activeWorkspaceOf($.model.snapshot);
    const account = workspace.adAccounts.find((item) => item.id === accountId);
    if (account?.currency === null) {
      return $.evolve({
        nextSeq: seq + 1,
        toasts: appendToast(
          $.model.toasts,
          seq,
          "Currency unknown",
          "warning",
          "Reconnect this ad account first.",
        ),
      });
    }

    const next = $.evolve({
      nextSeq: seq + 1,
      snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
        ...workspace,
        adAccounts: workspace.adAccounts.map((item) =>
          item.id === accountId
            ? {
                ...item,
                status: enableWrites ? ("writesApproved" as const) : ("connectedReadOnly" as const),
              }
            : item,
        ),
      })),
      toasts: appendToast(
        $.model.toasts,
        seq,
        enableWrites ? "Changes allowed for this ad account" : "This ad account is read-only",
        "info",
      ),
    });

    if (isLiveMutating($.model) && account !== undefined) {
      return next.run(
        ConfigureAdAccountWritesCommand.make({
          adAccountId: accountId,
          dailyBudgetCapCents: account.dailyBudgetCapCents,
          enableWrites,
          monthlySpendCeilingCents: account.monthlySpendCeilingCents,
          workspaceId: workspace.id,
        }).pipe(Command.map((result) => mapRemoteAction(result))),
      );
    }

    return next;
  },
};
