import { currencyOffset, exceedsSpendCeiling, majorDecimalToMinorUnits } from "@peal/shared/Ads";
import { formatMinorCurrency } from "@peal/ui/app";
import { Command } from "effect/ui";
import { adChangeAddsSpend, validateAdAccountCapDrafts } from "../../features/ads/AdsView.ts";
import { ANALYTICS_PAGE_SIZE, buildOrganicCsv } from "../../features/analytics/AnalyticsView.ts";
import { workspaceAddressOf } from "../../state/WorkspaceAddress.ts";
import type { SampleChangeProposal, SampleWorkspace } from "../../state/WorkspaceData.ts";
import { captureAppEvent } from "../../telemetry/PostHogClient.ts";
import {
  ApproveAdChangeCommand,
  ConfigureAdAccountWritesCommand,
  ConfigureXGuardrailCommand,
  DisconnectAdAccountCommand,
  ProposeAdChangeCommand,
  RejectAdChangeCommand,
  RollbackAdChangeCommand,
} from "../AppCommands.ts";
import {
  activeWorkspaceOf,
  appendToast,
  AppNavigation,
  remainingDaysInCurrentUtcMonth,
  updateActiveWorkspace,
} from "../AppHelpers.ts";
import type { AppMsg, AppUpdate } from "./shared.ts";
import { AppMessage, isLiveMutating, mapRemoteAction, triggerCsvBlobDownload } from "./shared.ts";

const defaultBoostDailyMinorUnits = (currency: string): number =>
  majorDecimalToMinorUnits(currencyOffset(currency) === 1 ? 5000 : 50, currency);

const resolveApprovalBlockerToast = (
  account: SampleWorkspace["adAccounts"][number] | undefined,
  target: SampleChangeProposal,
): { readonly description: string; readonly title: string } | null => {
  if (account === undefined) {
    return {
      description: "Connect the target ad account under Accounts before approving ad proposals.",
      title: "Ad account not connected",
    };
  }

  if (account.currency === null) {
    return {
      description:
        "Reconnect the target ad account to sync its currency before approving ad proposals.",
      title: "Currency unknown — reconnect this account",
    };
  }

  if (account.status !== "writesApproved") {
    return {
      description: "Enable writes under Accounts before approving ad proposals.",
      title: "Account is read-only",
    };
  }

  const remainingDays = remainingDaysInCurrentUtcMonth();
  if (
    adChangeAddsSpend(target) &&
    exceedsSpendCeiling(
      {
        currency: account.currency,
        dailyBudgetCapCents: account.dailyBudgetCapCents,
        monthlySpendCeilingCents: account.monthlySpendCeilingCents,
      },
      target.proposedDailyBudgetCents,
      account.currentMonthSpendCents,
      remainingDays,
    )
  ) {
    return {
      description: `${formatMinorCurrency(target.proposedDailyBudgetCents, account.currency)}/day exceeds ${account.name} limits.`,
      title: "Blocked by hard spend ceiling",
    };
  }

  return null;
};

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
    return validation.dailyError ?? validation.monthlyError ?? "Enter valid spend caps";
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
  dailyDraft: string | undefined,
  monthlyDraft: string | undefined,
): ValidatedAdAccountCapsResult => {
  if (account.currency === null) {
    return {
      description: "Reconnect this ad account before configuring spend caps.",
      ok: false,
      title: "Currency unknown — reconnect this account",
    };
  }

  const validation = validateAdAccountCapDrafts(account, dailyDraft, monthlyDraft);
  const { dailyResult, monthlyResult } = validation;
  const draftError = extractCapDraftError(validation);
  if (draftError !== null || dailyResult === null || monthlyResult === null) {
    return {
      description:
        "Spend caps were not saved. Enter non-negative amounts where daily cap does not exceed monthly ceiling.",
      ok: false,
      title: draftError ?? "Enter valid spend caps",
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
    return { ok: false, title: parseError ?? "Enter valid spend caps" };
  }

  return {
    dailyBudgetCapCents: dailyResult.minorUnits,
    monthlySpendCeilingCents: monthlyResult.minorUnits,
    ok: true,
  };
};

const applyUpdatedAdAccountCaps = (
  $: AppUpdate<"SavedAdAccountCaps">,
  workspaceId: string,
  account: SampleWorkspace["adAccounts"][number],
  dailyBudgetCapCents: number,
  monthlySpendCeilingCents: number,
) => {
  const seq = $.model.nextSeq;
  const { [account.id]: _clearedDaily, ...remainingDailyCapDrafts } = $.model.adDailyCapDrafts;
  const { [account.id]: _clearedMonthly, ...remainingMonthlyCeilingDrafts } =
    $.model.adMonthlyCeilingDrafts;

  const next = $.evolve({
    adDailyCapDrafts: remainingDailyCapDrafts,
    adMonthlyCeilingDrafts: remainingMonthlyCeilingDrafts,
    nextSeq: seq + 1,
    snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
      ...ws,
      adAccounts: ws.adAccounts.map((item) =>
        item.id === account.id ? { ...item, dailyBudgetCapCents, monthlySpendCeilingCents } : item,
      ),
    })),
    toasts: appendToast($.model.toasts, seq, "Ad spend caps updated", "success"),
  });

  if (isLiveMutating($.model)) {
    return next.run(
      ConfigureAdAccountWritesCommand.make({
        adAccountId: account.id,
        dailyBudgetCapCents,
        enableWrites: account.status === "writesApproved",
        monthlySpendCeilingCents,
        workspaceId,
      }).pipe(Command.map((res) => mapRemoteAction(res))),
    );
  }

  return next;
};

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
    const blocker = resolveApprovalBlockerToast(account, target);

    if (blocker !== null || account === undefined) {
      return $.evolve({
        nextSeq: seq + 1,
        toasts: appendToast(
          $.model.toasts,
          seq,
          blocker?.title ?? "Ad account not connected",
          "warning",
          blocker?.description,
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
        }).pipe(
          Command.map((res) =>
            AppMessage.RemoteActionCompleted({
              error: res.ok ? null : res.error,
              ok: res.ok,
              successMessage: res.ok ? "Ad proposal approved" : null,
            }),
          ),
        ),
      );
    }

    return $.evolve({
      nextSeq: seq + 1,
      snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
        ...ws,
        changeProposals: ws.changeProposals.map((proposal) =>
          proposal.id === proposalId
            ? {
                ...proposal,
                status: "verified" as const,
                verificationNote:
                  "Live read-back confirmed via platform Ads API — rollback snapshot captured.",
              }
            : proposal,
        ),
      })),
      toasts: appendToast($.model.toasts, seq, "Ad proposal approved & verified live", "success"),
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
      snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
        ...ws,
        xBillingMode: mode,
      })),
      toasts: appendToast($.model.toasts, seq, "X API billing mode updated", "success"),
    });

    if (isLiveMutating($.model)) {
      return next.run(
        ConfigureXGuardrailCommand.make({
          mode,
          monthlyCapCents: workspace.xMonthlyCapCents,
          workspaceId: workspace.id,
        }).pipe(
          Command.map((res) =>
            AppMessage.RemoteActionCompleted({
              error: res.ok ? null : res.error,
              ok: res.ok,
              successMessage: null,
            }),
          ),
        ),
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
    const metaAccount = workspace.adAccounts.find(
      (item) => item.network === "meta" && item.status !== "disconnected",
    );

    if (metaAccount === undefined) {
      return $.evolve({
        adsTab: "accounts" as const,
        nextSeq: seq + 1,
        toasts: appendToast(
          $.model.toasts,
          seq,
          "Connect a Meta Ads account first",
          "warning",
          "Boosting requires a connected Meta Ads account under Accounts.",
        ),
      });
    }

    if (metaAccount.currency === null) {
      return $.evolve({
        adsTab: "accounts" as const,
        boostPostId: null,
        nextSeq: seq + 1,
        toasts: appendToast(
          $.model.toasts,
          seq,
          "Currency unknown — reconnect this account",
          "warning",
          "Reconnect your Meta Ads account under Accounts before proposing a boost.",
        ),
      });
    }

    const boostCurrency = metaAccount.currency;
    const boostDailyMinor = defaultBoostDailyMinorUnits(boostCurrency);
    const zeroBudgetLabel = `${formatMinorCurrency(0, boostCurrency)}/day`;
    const dailyBudgetLabel = `${formatMinorCurrency(boostDailyMinor, boostCurrency)}/day`;
    const proposedValueLabel = `Boost: ${post.title}`;
    const rationaleText = `Boost organic post "${post.title}" at ${dailyBudgetLabel} within workspace Meta Ads spend ceilings.`;

    captureAppEvent("ad_change_proposed", { kind: "boostPost" });

    if (isLiveMutating($.model)) {
      return $.evolve({ adsTab: "queue" as const, boostPostId: null, nextSeq: seq + 1 }).run(
        ProposeAdChangeCommand.make({
          adAccountId: metaAccount.id,
          campaignId: null,
          currentValue: zeroBudgetLabel,
          estimatedDailySpendDeltaCents: boostDailyMinor,
          field: "boostDailyBudgetUsd",
          kind: "boostOrganicPost",
          linkedPostId: post.id,
          network: "meta",
          proposedDailyBudgetCents: boostDailyMinor,
          proposedValue: proposedValueLabel,
          rationale: rationaleText,
          targetRef: `adset_boost_${post.id}`,
          workspaceId: workspace.id,
        }).pipe(
          Command.map((res) =>
            AppMessage.RemoteActionCompleted({
              error: res.ok ? null : res.error,
              ok: res.ok,
              successMessage: res.ok ? "Boost proposal created" : null,
            }),
          ),
        ),
      );
    }

    const proposal: SampleChangeProposal = {
      adAccountId: metaAccount.id,
      campaignId: null,
      currentValue: zeroBudgetLabel,
      estimatedDailySpendDeltaCents: boostDailyMinor,
      field: "boostDailyBudgetUsd",
      id: `prop_boost_${String(seq)}`,
      kind: "boostOrganicPost",
      linkedPostId: post.id,
      network: "meta",
      proposedByKind: "member",
      proposedByLabel: `${$.model.snapshot.account.name} (Owner)`,
      proposedDailyBudgetCents: boostDailyMinor,
      proposedValue: proposedValueLabel,
      rationale: rationaleText,
      status: "pendingApproval",
      targetRef: `adset_boost_${post.id}`,
      verificationNote: null,
    };

    return $.evolve({
      adsTab: "queue" as const,
      boostPostId: null,
      nextSeq: seq + 1,
      snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
        ...ws,
        changeProposals: [proposal, ...ws.changeProposals],
      })),
      toasts: appendToast($.model.toasts, seq, "Boost proposal created", "info"),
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
      snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
        ...ws,
        adAccounts: ws.adAccounts.filter((acct) => acct.id !== accountId),
      })),
      toasts: appendToast($.model.toasts, seq, "Ad account disconnected", "info"),
    });

    if (isLiveMutating($.model)) {
      return next.run(
        DisconnectAdAccountCommand.make({
          adAccountId: accountId,
          workspaceId: workspace.id,
        }).pipe(
          Command.map((res) =>
            AppMessage.RemoteActionCompleted({
              error: res.ok ? null : res.error,
              ok: res.ok,
              successMessage: null,
            }),
          ),
        ),
      );
    }

    return next;
  },

  DismissedBoostPrompt: ($: AppUpdate<"DismissedBoostPrompt">) => $.evolve({ boostPostId: null }),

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
      toasts: appendToast($.model.toasts, seq, "Downloaded organic analytics CSV", "success"),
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
      snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
        ...ws,
        changeProposals: ws.changeProposals.map((proposal) =>
          proposal.id === proposalId ? { ...proposal, status: "rejected" as const } : proposal,
        ),
      })),
      toasts: appendToast($.model.toasts, seq, "Ad proposal rejected", "info"),
    });

    if (isLiveMutating($.model)) {
      return next.run(
        RejectAdChangeCommand.make({
          proposalId,
          reason: "Rejected by workspace owner",
          workspaceId: workspace.id,
        }).pipe(
          Command.map((res) =>
            AppMessage.RemoteActionCompleted({
              error: res.ok ? null : res.error,
              ok: res.ok,
              successMessage: null,
            }),
          ),
        ),
      );
    }

    return next;
  },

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
            }).pipe(
              Command.map((res) =>
                AppMessage.RemoteActionCompleted({
                  error: res.ok ? null : res.error,
                  ok: res.ok,
                  successMessage: res.ok ? "Rollback started" : null,
                }),
              ),
            ),
          );
    }

    return $.evolve({
      nextSeq: seq + 1,
      snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
        ...ws,
        changeProposals: ws.changeProposals.map((proposal) =>
          proposal.id === proposalId
            ? {
                ...proposal,
                status: "rolledBack" as const,
                verificationNote:
                  "Reverted live campaign state to pre-change snapshot via 1-click rollback.",
              }
            : proposal,
        ),
      })),
      toasts: appendToast($.model.toasts, seq, "Ad change rolled back live", "info"),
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

    const resolved = resolveValidatedAdAccountCaps(
      account,
      $.model.adDailyCapDrafts[accountId],
      $.model.adMonthlyCeilingDrafts[accountId],
    );
    if (!resolved.ok) {
      const seq = $.model.nextSeq;

      return $.evolve({
        nextSeq: seq + 1,
        toasts: appendToast($.model.toasts, seq, resolved.title, "warning", resolved.description),
      });
    }

    return applyUpdatedAdAccountCaps(
      $,
      workspace.id,
      account,
      resolved.dailyBudgetCapCents,
      resolved.monthlySpendCeilingCents,
    );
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
          "Currency unknown — reconnect this account",
          "warning",
          "Reconnect this ad account before changing write permissions.",
        ),
      });
    }

    const next = $.evolve({
      nextSeq: seq + 1,
      snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
        ...ws,
        adAccounts: ws.adAccounts.map((item) =>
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
        enableWrites ? "Approved ad writes enabled" : "Ad account set to read-only",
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
        }).pipe(
          Command.map((res) =>
            AppMessage.RemoteActionCompleted({
              error: res.ok ? null : res.error,
              ok: res.ok,
              successMessage: null,
            }),
          ),
        ),
      );
    }

    return next;
  },

  ToggledAnalyticsCsvPreview: ($: AppUpdate<"ToggledAnalyticsCsvPreview">) =>
    $.evolve({ analyticsCsvOpen: !$.model.analyticsCsvOpen }),
};
