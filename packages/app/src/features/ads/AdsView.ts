import type { AdNetwork } from "@peal/shared/Ads";
import {
  AD_CHANGE_LABELS,
  currencyOffset,
  DEFAULT_MAX_24H_BUDGET_DELTA_PCT,
  exceedsBudgetChangeLimit,
  exceedsSpendCeiling,
  majorDecimalToMinorUnits,
} from "@peal/shared/Ads";
import type { PealAreaChartPoint, PealChartMetricTab } from "@peal/ui/app";
import {
  adNetworkMeta,
  cx,
  formatCompactCount,
  formatCurrencyMinorTotals,
  formatInteger,
  formatMinorCurrency,
  minorUnitsToInputString,
  PealAdNetworkLabel,
  PealAreaChart,
  PealBadge,
  PealButton,
  PealCallout,
  PealCard,
  PealEmptyState,
  PealIcon,
  pealIcons,
  PealInput,
  PealMeter,
  PealSwitch,
  PealTabs,
} from "@peal/ui/app";
import type { Html } from "effect/ui/html";
import { buildChartDateLabels, remainingDaysInCurrentUtcMonth } from "../../app/AppHelpers.ts";
import type {
  SampleAdAccount,
  SampleAdCampaign,
  SampleChangeProposal,
  SamplePost,
} from "../../state/WorkspaceData.ts";
import { formatAdToken, formatAttributionWindow } from "./AdCopy.ts";

type AdsTab = "overview" | "queue" | "accounts";
type AdsChartRange = "7d" | "14d" | "30d";
type AdsMetricTab = "spend" | "clicks" | "conversions";

interface AdsViewOptions<M> {
  readonly accounts: readonly SampleAdAccount[];
  readonly activeMetric: AdsMetricTab;
  readonly activeTab: AdsTab;
  readonly boostPost: SamplePost | null;
  readonly campaigns: readonly SampleAdCampaign[];
  readonly chartRange: AdsChartRange;
  readonly dailyCapDrafts?: Readonly<Record<string, string>>;
  readonly hoveredChartIndex: number | null;
  readonly isDemoMode?: boolean;
  readonly monthlyCeilingDrafts?: Readonly<Record<string, string>>;
  readonly onApproveProposal: (proposalId: string) => M;
  readonly onChangeAccountDailyCap?: (accountId: string, dollars: string) => M;
  readonly onChangeAccountMonthlyCeiling?: (accountId: string, dollars: string) => M;
  readonly onConnectAdNetwork?: (network: AdNetwork) => M;
  readonly onCreateBoostProposal: (postId: string) => M;
  readonly onDisconnectAdAccount?: (accountId: string) => M;
  readonly onDismissBoostPrompt: M;
  readonly onHoverChartPoint: (index: number | null) => M;
  readonly onRejectProposal: (proposalId: string) => M;
  readonly onRollbackProposal: (proposalId: string) => M;
  readonly onSaveAccountCaps?: (accountId: string) => M;
  readonly onSelectChartRange: (range: AdsChartRange) => M;
  readonly onSelectMetric: (metric: AdsMetricTab) => M;
  readonly onSelectTab: (tab: AdsTab) => M;
  readonly onToggleAccountWrites: (accountId: string, enableWrites: boolean) => M;
  readonly proposals: readonly SampleChangeProposal[];
  readonly tiktokAdsConfigured?: boolean;
}

const proposalTone: Readonly<
  Record<
    SampleChangeProposal["status"],
    "neutral" | "blue" | "lavender" | "yellow" | "success" | "danger"
  >
> = {
  approved: "blue",
  executing: "blue",
  failed: "danger",
  pendingApproval: "yellow",
  rejected: "neutral",
  rolledBack: "neutral",
  verified: "success",
};

const proposalLabel: Readonly<Record<SampleChangeProposal["status"], string>> = {
  approved: "Approved",
  executing: "Executing",
  failed: "Failed",
  pendingApproval: "Pending approval",
  rejected: "Rejected",
  rolledBack: "Rolled back",
  verified: "Live verified",
};

const adsTrendWeights: readonly number[] = [
  0.072, 0.076, 0.079, 0.081, 0.084, 0.085, 0.086, 0.087, 0.088, 0.089, 0.09, 0.092,
];

const adsChartMetaByMetric = {
  clicks: { color: "#415eee", title: "Paid clicks" },
  conversions: { color: "#10b981", title: "Paid conversions" },
  spend: { color: "#9278f5", title: "Daily spend" },
} as const;

const adNetworkShortName: Readonly<Record<AdNetwork, string>> = {
  google: "Google",
  meta: "Meta",
  tiktok: "TikTok",
  x: "X",
};

const currencyInputStep = (currency: string): string => {
  const offset = currencyOffset(currency);
  if (offset === 1) {
    return "1";
  }

  if (offset === 1000) {
    return "0.001";
  }

  return "0.01";
};

const secondaryNetworkSeriesLabel = (campaigns: readonly SampleAdCampaign[]): string => {
  const nonMetaSet = new Set<AdNetwork>();
  for (const campaign of campaigns) {
    if (campaign.network !== "meta") {
      nonMetaSet.add(campaign.network);
    }
  }
  const nonMeta = [...nonMetaSet];
  if (nonMeta.length === 0) {
    return "Google Ads";
  }

  if (nonMeta.length === 1 && nonMeta[0] !== undefined) {
    return adNetworkMeta[nonMeta[0]].label;
  }

  return nonMeta.map((network) => adNetworkShortName[network]).join(" + ");
};

const buildAdsSeries = (
  campaigns: readonly SampleAdCampaign[],
  metric: AdsMetricTab,
  range: AdsChartRange,
  isDemoMode: boolean,
): readonly PealAreaChartPoint[] => {
  const labels = buildChartDateLabels(range, isDemoMode);
  const rawWeights = adsTrendWeights.slice(-labels.length);
  const weightSum = rawWeights.reduce((sum, weight) => sum + weight, 0) || 1;
  const pick = (campaign: SampleAdCampaign): number => {
    if (metric === "spend") {
      return campaign.spendCents;
    }

    return metric === "clicks" ? campaign.clicks : campaign.conversions;
  };
  const metaTotal = campaigns
    .filter((campaign) => campaign.network === "meta")
    .reduce((sum, campaign) => sum + pick(campaign), 0);
  const otherTotal = campaigns
    .filter((campaign) => campaign.network !== "meta")
    .reduce((sum, campaign) => sum + pick(campaign), 0);

  return labels.map((label, index) => {
    const share = (rawWeights[index] ?? 0) / weightSum;

    return {
      label,
      primary: Math.round(metaTotal * share),
      secondary: Math.round(otherTotal * share),
    };
  });
};

interface ProposalBlocker {
  readonly body: string;
  readonly title: string;
}

const UNKNOWN_CURRENCY_MESSAGE = "Currency unknown — reconnect this account";

const defaultBoostDailyMinorUnits = (currency: string): number =>
  majorDecimalToMinorUnits(currencyOffset(currency) === 1 ? 5000 : 50, currency);

const setsNoBudget = (proposal: Pick<SampleChangeProposal, "kind">): boolean =>
  proposal.kind === "pauseCampaign" || proposal.kind === "addNegativeKeyword";

/** Whether a change needs room under the caps. Lowering a budget never does. */
export const adChangeAddsSpend = (
  proposal: Pick<
    SampleChangeProposal,
    "currentDailyBudgetCents" | "kind" | "proposedDailyBudgetCents"
  >,
): boolean =>
  !setsNoBudget(proposal) &&
  !(
    proposal.kind === "updateBudget" &&
    proposal.proposedDailyBudgetCents < (proposal.currentDailyBudgetCents ?? 0)
  );

const resolveBudgetChangeBlocker = (
  proposal: SampleChangeProposal,
  account: SampleAdAccount,
): ProposalBlocker | null => {
  if (proposal.kind !== "updateBudget") {
    return null;
  }

  const current = proposal.currentDailyBudgetCents ?? 0;
  if (current <= 0) {
    return {
      body: "Peal hasn't read this campaign's daily budget from the ad network yet. Refresh the page in a minute. If this message is still here, reject the proposal and propose it again.",
      title: "Current budget not confirmed",
    };
  }

  const limitPct = account.max24hBudgetDeltaPct ?? DEFAULT_MAX_24H_BUDGET_DELTA_PCT;

  return exceedsBudgetChangeLimit(current, proposal.proposedDailyBudgetCents, limitPct)
    ? {
        body: `This moves the daily budget by more than the ${String(limitPct)}% this account allows in 24 hours.`,
        title: "Changes too much in 24 hours",
      }
    : null;
};

const resolveProposalBlocker = (
  proposal: SampleChangeProposal,
  account: SampleAdAccount | undefined,
  remainingDays: number,
): ProposalBlocker | null => {
  if (account === undefined) {
    return {
      body: "Connect the target ad account and configure spend caps under Accounts before approving.",
      title: "Ad account not connected",
    };
  }

  if (account.currency === null) {
    return {
      body: UNKNOWN_CURRENCY_MESSAGE,
      title: "Account currency unknown",
    };
  }

  if (account.status !== "writesApproved") {
    return {
      body: "Enable writes under Accounts before approving.",
      title: "Account is read-only",
    };
  }

  const budgetChangeBlocker = resolveBudgetChangeBlocker(proposal, account);
  if (budgetChangeBlocker !== null) {
    return budgetChangeBlocker;
  }

  const breachesCap =
    adChangeAddsSpend(proposal) &&
    exceedsSpendCeiling(
      {
        currency: account.currency,
        dailyBudgetCapCents: account.dailyBudgetCapCents,
        monthlySpendCeilingCents: account.monthlySpendCeilingCents,
      },
      proposal.proposedDailyBudgetCents,
      account.currentMonthSpendCents,
      remainingDays,
    );

  if (breachesCap) {
    return {
      body: `Proposed daily budget (${formatMinorCurrency(proposal.proposedDailyBudgetCents, account.currency)}/day) goes past this account's daily cap or monthly ceiling. It keeps running after this month, so it has to fit a whole month too.`,
      title: "Exceeds spend ceiling",
    };
  }

  return null;
};

type AdCapFieldParseResult =
  | { readonly ok: true; readonly minorUnits: number }
  | { readonly error: string; readonly ok: false };

const DECIMAL_AMOUNT_RE = /^(?:\d+(?:\.\d+)?|\.\d+)$/u;

/** Strictly parses a major-unit spend cap draft into canonical ISO-4217 minor units. */
const parseAdCapDraft = (
  draft: string | undefined,
  existingMinorUnits: number,
  currency: string,
): AdCapFieldParseResult => {
  if (draft === undefined) {
    return { minorUnits: existingMinorUnits, ok: true };
  }

  const trimmed = draft.trim();
  if (trimmed.length === 0) {
    return { error: "Enter a number (0 or greater).", ok: false };
  }

  const parsed = Number(trimmed);
  if (parsed < 0 || trimmed.startsWith("-")) {
    return { error: "Must be 0 or greater.", ok: false };
  }

  if (!DECIMAL_AMOUNT_RE.test(trimmed) || !Number.isFinite(parsed)) {
    return { error: "Enter a valid number.", ok: false };
  }

  const minorUnits = majorDecimalToMinorUnits(parsed, currency);
  if (!Number.isSafeInteger(minorUnits)) {
    return { error: "Amount is too large.", ok: false };
  }

  return { minorUnits, ok: true };
};

interface AdAccountCapValidation {
  readonly dailyError: string | null;
  readonly dailyResult: AdCapFieldParseResult | null;
  readonly dirty: boolean;
  readonly monthlyError: string | null;
  readonly monthlyResult: AdCapFieldParseResult | null;
  readonly valid: boolean;
}

/** Validates daily cap and monthly ceiling drafts together against the account currency. */
export const validateAdAccountCapDrafts = (
  account: Pick<SampleAdAccount, "currency" | "dailyBudgetCapCents" | "monthlySpendCeilingCents">,
  dailyDraft: string | undefined,
  monthlyDraft: string | undefined,
): AdAccountCapValidation => {
  const currency = account.currency;
  if (currency === null) {
    return {
      dailyError: null,
      dailyResult: null,
      dirty: false,
      monthlyError: null,
      monthlyResult: null,
      valid: false,
    };
  }

  const dailyResult = parseAdCapDraft(dailyDraft, account.dailyBudgetCapCents, currency);
  const monthlyResult = parseAdCapDraft(monthlyDraft, account.monthlySpendCeilingCents, currency);
  let dailyError: string | null = dailyResult.ok ? null : dailyResult.error;
  const monthlyError: string | null = monthlyResult.ok ? null : monthlyResult.error;

  if (dailyResult.ok && monthlyResult.ok && dailyResult.minorUnits > monthlyResult.minorUnits) {
    dailyError = "Daily cap cannot exceed monthly ceiling.";
  }

  const valid = dailyError === null && monthlyError === null && dailyResult.ok && monthlyResult.ok;
  const dirty =
    valid &&
    (dailyResult.minorUnits !== account.dailyBudgetCapCents ||
      monthlyResult.minorUnits !== account.monthlySpendCeilingCents);

  return { dailyError, dailyResult, dirty, monthlyError, monthlyResult, valid };
};

const renderProposalSpendMeter = <M>(
  h: Html.H<M>,
  proposalId: string,
  account: SampleAdAccount | undefined,
) => {
  if (account === undefined || account.currency === null) {
    return false;
  }

  return PealMeter(h, {
    key: `cap-${proposalId}`,
    label: `Monthly spend ceiling (${account.name})`,
    max: Math.max(1, account.monthlySpendCeilingCents),
    value: account.currentMonthSpendCents,
    valueText: `${formatMinorCurrency(account.currentMonthSpendCents, account.currency)} / ${formatMinorCurrency(account.monthlySpendCeilingCents, account.currency)}`,
  });
};

const formatProposalAmount = (minorUnits: number, currency: string | null | undefined): string =>
  currency === null || currency === undefined
    ? `${formatInteger(minorUnits)} minor units (currency unknown)`
    : formatMinorCurrency(minorUnits, currency);

const formatDailySpendDelta = (
  deltaMinorUnits: number,
  currency: string | null | undefined,
): string => {
  const sign = deltaMinorUnits > 0 ? "+" : "-";
  const amount = formatProposalAmount(Math.abs(deltaMinorUnits), currency);

  return `${sign}${amount}/day`;
};

const verificationNoteStyle = (status: SampleChangeProposal["status"]) => {
  if (status === "verified") {
    return {
      className: "flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-400",
      icon: pealIcons.check,
    };
  }

  if (status === "rolledBack") {
    return {
      className: "flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-400",
      icon: pealIcons.refreshCw,
    };
  }

  if (status === "failed") {
    return {
      className: "flex items-center gap-1.5 text-xs text-red-700 dark:text-red-400",
      icon: pealIcons.circleAlert,
    };
  }

  return {
    className: "flex items-center gap-1.5 text-xs text-muted-foreground",
    icon: pealIcons.info,
  };
};

const currentBudgetLabel = (
  proposal: SampleChangeProposal,
  currency: string | null | undefined,
): string => {
  if (proposal.kind === "createPausedCampaign" || proposal.kind === "boostOrganicPost") {
    return "New campaign";
  }

  if (proposal.currentDailyBudgetCents === undefined) {
    return "Not confirmed yet";
  }

  return proposal.currentDailyBudgetCents > 0
    ? formatProposalAmount(proposal.currentDailyBudgetCents, currency)
    : "None";
};

const approvedBudgetLabel = (
  proposal: SampleChangeProposal,
  currency: string | null | undefined,
): string => {
  if (proposal.kind === "pauseCampaign") {
    return "Paused";
  }

  if (proposal.kind === "addNegativeKeyword") {
    return "No change";
  }

  const amount = formatProposalAmount(proposal.proposedDailyBudgetCents, currency);

  return proposal.kind === "resumeCampaign" ? `Up to ${amount}` : amount;
};

/** A new campaign's name and a keyword are the only words from the proposal that run as written. */
const WRITTEN_VALUE_LABELS: ReadonlyMap<SampleChangeProposal["kind"], string> = new Map([
  ["addNegativeKeyword", "Keyword"],
  ["boostOrganicPost", "Campaign name"],
  ["createPausedCampaign", "Campaign name"],
]);

const renderProposalFact = <M>(h: Html.H<M>, label: string, value: string) =>
  h.div
    .class("min-w-0")
    .children(
      h.dt.class("text-[11px] text-muted-foreground").children(label),
      h.dd
        .class("mt-0.5 break-words font-mono text-[13px] font-medium tabular-nums text-foreground")
        .children(value),
    );

const renderProposalCard = <M>(
  h: Html.H<M>,
  proposal: SampleChangeProposal,
  account: SampleAdAccount | undefined,
  remainingDays: number,
  options: AdsViewOptions<M>,
) => {
  const blocker = resolveProposalBlocker(proposal, account, remainingDays);
  const blockerId = `proposal-blocker-${proposal.id}`;
  const isPending = proposal.status === "pendingApproval";
  const currency = account?.currency;
  const approvedBudget = approvedBudgetLabel(proposal, currency);
  const writtenLabel = WRITTEN_VALUE_LABELS.get(proposal.kind);
  const showSpendDelta = proposal.estimatedDailySpendDeltaCents !== 0;
  const noteStyle = verificationNoteStyle(proposal.status);

  return PealCard(h, {
    action: [
      PealAdNetworkLabel(h, { network: proposal.network }),
      PealBadge(h, {
        label: proposalLabel[proposal.status],
        tone: proposalTone[proposal.status],
      }),
    ],
    children: [
      h.div.class("space-y-3").children(
        h.p
          .class("max-w-[75ch] text-[13px] leading-relaxed text-gray-700 dark:text-obsidian-200")
          .children(proposal.rationale),
        h.div.children(
          PealBadge(h, {
            label: `Proposed by ${proposal.proposedByLabel}`,
            tone: proposal.proposedByKind === "agent" ? "lavender" : "neutral",
          }),
        ),
        h.dl
          .class(
            cx(
              "grid grid-cols-1 gap-3",
              showSpendDelta ? "sm:grid-cols-2 lg:grid-cols-4" : "sm:grid-cols-3",
            ),
          )
          .children(
            // A keyword doesn't touch the budget, so Peal doesn't read it for one.
            proposal.kind !== "addNegativeKeyword" &&
              renderProposalFact(h, "Daily budget now", currentBudgetLabel(proposal, currency)),
            renderProposalFact(h, "Daily budget after approval", approvedBudget),
            showSpendDelta &&
              renderProposalFact(
                h,
                "Daily spend change",
                formatDailySpendDelta(proposal.estimatedDailySpendDeltaCents, currency),
              ),
            renderProposalFact(h, "Applies to", proposal.targetRef),
            writtenLabel !== undefined &&
              renderProposalFact(h, writtenLabel, proposal.proposedValue),
          ),
        renderProposalSpendMeter(h, proposal.id, account),
        blocker !== null &&
          isPending &&
          h.div.attr("id", blockerId).children(
            PealCallout(h, {
              body: blocker.body,
              title: blocker.title,
              tone: "warning",
            }),
          ),
        proposal.verificationNote !== null &&
          h.p
            .class(noteStyle.className)
            .children(
              PealIcon(h, noteStyle.icon, "h-3.5 w-3.5 shrink-0"),
              proposal.verificationNote,
            ),
        h.div.class("flex flex-wrap items-center justify-end gap-2").children(
          isPending &&
            PealButton(h, {
              children: ["Reject"],
              onPress: options.onRejectProposal(proposal.id),
              size: "sm",
              variant: "secondary",
            }),
          isPending &&
            PealButton(h, {
              ...(blocker !== null ? { ariaDescribedBy: blockerId } : {}),
              children: [
                setsNoBudget(proposal)
                  ? "Approve"
                  : `Approve ${approvedBudget.replace("Up to", "up to")}/day`,
              ],
              disabled: blocker !== null,
              focusableWhenDisabled: true,
              onPress: options.onApproveProposal(proposal.id),
              size: "sm",
              variant: "primary",
            }),
          proposal.status === "verified" &&
            PealButton(h, {
              children: ["Rollback"],
              onPress: options.onRollbackProposal(proposal.id),
              size: "sm",
              variant: "danger",
            }),
        ),
      ),
    ],
    key: proposal.id,
    title: AD_CHANGE_LABELS[proposal.kind],
  });
};

const renderConnectAdNetworkButtons = <M>(
  h: Html.H<M>,
  onConnectAdNetwork: (network: AdNetwork) => M,
  options: { readonly primaryFirst: boolean; readonly showTikTok: boolean },
) => [
  PealButton(h, {
    children: ["Connect Meta Ads"],
    onPress: onConnectAdNetwork("meta"),
    size: "sm",
    variant: options.primaryFirst ? "primary" : "secondary",
  }),
  PealButton(h, {
    children: ["Connect Google Ads"],
    onPress: onConnectAdNetwork("google"),
    size: "sm",
    variant: "secondary",
  }),
  ...(options.showTikTok
    ? [
        PealButton(h, {
          children: ["Connect TikTok Ads"],
          onPress: onConnectAdNetwork("tiktok"),
          size: "sm",
          variant: "secondary",
        }),
      ]
    : []),
];

const renderBoostCallout = <M>(
  h: Html.H<M>,
  boostPost: { readonly id: string; readonly title: string },
  metaAccount: SampleAdAccount | undefined,
  options: AdsViewOptions<M>,
) => {
  const primaryBoostAction = [];
  let calloutBody: string;
  let calloutTone: "info" | "warning" = "warning";

  if (metaAccount === undefined) {
    calloutBody = `Connect a Meta Ads account under Accounts before proposing a boost for "${boostPost.title}".`;
    if (options.onConnectAdNetwork !== undefined) {
      primaryBoostAction.push(
        PealButton(h, {
          children: ["Connect Meta Ads"],
          onPress: options.onConnectAdNetwork("meta"),
          size: "sm",
          variant: "primary",
        }),
      );
    }
  } else if (metaAccount.currency === null) {
    calloutBody = `${UNKNOWN_CURRENCY_MESSAGE} before proposing a boost for "${boostPost.title}".`;
    primaryBoostAction.push(
      PealButton(h, {
        children: ["Go to Accounts"],
        onPress: options.onSelectTab("accounts"),
        size: "sm",
        variant: "secondary",
      }),
      PealButton(h, {
        children: ["Propose boost"],
        disabled: true,
        focusableWhenDisabled: true,
        onPress: options.onCreateBoostProposal(boostPost.id),
        size: "sm",
        variant: "primary",
      }),
    );
  } else {
    const dailyMinor = defaultBoostDailyMinorUnits(metaAccount.currency);
    const dailyLabel = formatMinorCurrency(dailyMinor, metaAccount.currency);
    calloutBody = `Boost "${boostPost.title}" at ${dailyLabel}/day. It needs approval, and the campaign starts paused.`;
    calloutTone = "info";
    primaryBoostAction.push(
      PealButton(h, {
        children: [`Propose ${dailyLabel}/day boost`],
        onPress: options.onCreateBoostProposal(boostPost.id),
        size: "sm",
        variant: "primary",
      }),
    );
  }

  return PealCallout(h, {
    action: [
      ...primaryBoostAction,
      PealButton(h, {
        children: ["Cancel"],
        onPress: options.onDismissBoostPrompt,
        size: "sm",
        variant: "ghost",
      }),
    ],
    body: calloutBody,
    title: "Boost post",
    tone: calloutTone,
  });
};

const renderCampaignStatCell = <M>(h: Html.H<M>, label: string, value: string) =>
  h.div
    .class("min-w-0")
    .children(
      h.dt.class("text-xs text-muted-foreground").children(label),
      h.dd.class("mt-1 text-base tabular-nums text-foreground").children(value),
    );

const renderCampaignCard = <M>(
  h: Html.H<M>,
  campaign: SampleAdCampaign,
  campaignCurrency: string,
) => {
  const dailyBudgetCents = campaign.dailyBudgetCents ?? null;
  const status = campaign.status ?? null;

  return PealCard(h, {
    action: [
      PealAdNetworkLabel(h, { network: campaign.network }),
      ...(status !== null
        ? [
            PealBadge(h, {
              label: status === "active" ? "Active" : "Paused",
              tone: status === "active" ? "success" : "neutral",
            }),
          ]
        : []),
    ],
    children: [
      h.div
        .class("space-y-4")
        .children(
          h.dl
            .class(
              cx(
                "grid grid-cols-2 gap-x-6 gap-y-4 border-y border-border py-4",
                dailyBudgetCents !== null ? "sm:grid-cols-4" : "sm:grid-cols-3",
              ),
            )
            .children(
              renderCampaignStatCell(
                h,
                "Spend",
                formatMinorCurrency(campaign.spendCents, campaignCurrency),
              ),
              dailyBudgetCents !== null &&
                renderCampaignStatCell(
                  h,
                  "Daily budget",
                  formatMinorCurrency(dailyBudgetCents, campaignCurrency),
                ),
              renderCampaignStatCell(h, "Clicks", formatInteger(campaign.clicks)),
              renderCampaignStatCell(h, "Conversions", String(campaign.conversions)),
            ),
          h.p
            .class("text-xs leading-relaxed text-muted-foreground")
            .children(
              [
                `Attribution: ${formatAttributionWindow(campaign.attributionWindow)}`,
                `Conversion: ${formatAdToken(campaign.conversionAction)}`,
                ...(campaign.linkedPostId !== null ? ["Boosts one of your posts"] : []),
              ].join(" · "),
            ),
        ),
    ],
    description: `${formatCompactCount(campaign.impressions)} paid impressions`,
    key: campaign.id,
    title: campaign.name,
  });
};

const renderAdAccountSpendOverview = <M>(h: Html.H<M>, account: SampleAdAccount) => {
  const accountCurrency = account.currency;
  if (accountCurrency === null) {
    return PealCallout(h, {
      body: UNKNOWN_CURRENCY_MESSAGE,
      title: "Currency unknown",
      tone: "warning",
    });
  }

  return h.div.class("space-y-4").children(
    PealMeter(h, {
      key: `acct-month-${account.id}`,
      label: "Monthly ceiling",
      max: Math.max(1, account.monthlySpendCeilingCents),
      value: account.currentMonthSpendCents,
      valueText: `${formatMinorCurrency(account.currentMonthSpendCents, accountCurrency)} / ${formatMinorCurrency(account.monthlySpendCeilingCents, accountCurrency)}`,
    }),
    h.p
      .class("text-xs text-muted-foreground")
      .children(
        `Daily cap: ${formatMinorCurrency(account.dailyBudgetCapCents, accountCurrency)}/day · ${accountCurrency}`,
      ),
  );
};

const resolveAdAccountCapFieldState = <M>(account: SampleAdAccount, options: AdsViewOptions<M>) => {
  const currency = account.currency;
  if (currency === null) {
    return {
      capStep: "1",
      currencyUnknown: true,
      dailyLabel: "Daily cap",
      dailyVal: "",
      monthlyLabel: "Monthly ceiling",
      monthlyVal: "",
    };
  }

  return {
    capStep: currencyInputStep(currency),
    currencyUnknown: false,
    dailyLabel: `Daily cap (${currency})`,
    dailyVal:
      options.dailyCapDrafts?.[account.id] ??
      minorUnitsToInputString(account.dailyBudgetCapCents, currency),
    monthlyLabel: `Monthly ceiling (${currency})`,
    monthlyVal:
      options.monthlyCeilingDrafts?.[account.id] ??
      minorUnitsToInputString(account.monthlySpendCeilingCents, currency),
  };
};

const renderAdAccountCapInputs = <M>(
  h: Html.H<M>,
  account: SampleAdAccount,
  options: AdsViewOptions<M>,
  capValidation: AdAccountCapValidation,
) => {
  const onDaily = options.onChangeAccountDailyCap;
  const onMonthly = options.onChangeAccountMonthlyCeiling;
  if (onDaily === undefined || onMonthly === undefined || options.onSaveAccountCaps === undefined) {
    return false;
  }

  const fields = resolveAdAccountCapFieldState(account, options);

  return h.div.class("grid grid-cols-1 gap-2.5 sm:grid-cols-2").children(
    PealInput(h, {
      disabled: fields.currencyUnknown,
      error: capValidation.dailyError,
      id: `ad-daily-cap-${account.id}`,
      label: fields.dailyLabel,
      min: "0",
      onInput: (val) => onDaily(account.id, val),
      step: fields.capStep,
      type: "number",
      value: fields.dailyVal,
    }),
    PealInput(h, {
      disabled: fields.currencyUnknown,
      error: capValidation.monthlyError,
      id: `ad-monthly-cap-${account.id}`,
      label: fields.monthlyLabel,
      min: "0",
      onInput: (val) => onMonthly(account.id, val),
      step: fields.capStep,
      type: "number",
      value: fields.monthlyVal,
    }),
  );
};

const renderAdAccountHeaderAction = <M>(
  h: Html.H<M>,
  account: SampleAdAccount,
  writesEnabled: boolean,
) => [
  PealAdNetworkLabel(h, { network: account.network }),
  PealBadge(h, {
    label: writesEnabled ? "Writes approved" : "Read-only",
    tone: writesEnabled ? "blue" : "neutral",
  }),
];

const renderAdAccountFooterActions = <M>(
  h: Html.H<M>,
  account: SampleAdAccount,
  options: AdsViewOptions<M>,
  disabledSave: boolean,
) => {
  const showDisconnect = options.onDisconnectAdAccount !== undefined;
  const showSave = options.onSaveAccountCaps !== undefined;
  if (!showDisconnect && !showSave) {
    return false;
  }

  return h.div.class("flex flex-wrap items-center justify-end gap-2").children(
    showDisconnect &&
      options.onDisconnectAdAccount !== undefined &&
      PealButton(h, {
        children: ["Disconnect"],
        onPress: options.onDisconnectAdAccount(account.id),
        size: "sm",
        variant: "ghost",
      }),
    showSave &&
      options.onSaveAccountCaps !== undefined &&
      PealButton(h, {
        children: ["Save caps"],
        disabled: disabledSave,
        onPress: options.onSaveAccountCaps(account.id),
        size: "sm",
        variant: "secondary",
      }),
  );
};

const renderAdAccountCard = <M>(
  h: Html.H<M>,
  account: SampleAdAccount,
  options: AdsViewOptions<M>,
) => {
  const writesEnabled = account.status === "writesApproved";
  const currencyUnknown = account.currency === null;
  const capValidation = validateAdAccountCapDrafts(
    account,
    options.dailyCapDrafts?.[account.id],
    options.monthlyCeilingDrafts?.[account.id],
  );
  const saveDisabled = currencyUnknown || !capValidation.valid || !capValidation.dirty;

  return PealCard(h, {
    action: renderAdAccountHeaderAction(h, account, writesEnabled),
    children: [
      h.div.class("space-y-4").children(
        renderAdAccountSpendOverview(h, account),
        renderAdAccountCapInputs(h, account, options, capValidation),
        PealSwitch(h, {
          align: "right",
          checked: writesEnabled,
          description: "Owners can approve ad proposals within caps. Agents stay propose-only.",
          disabled: currencyUnknown,
          label: "Allow approved writes",
          name: `writes-${account.id}`,
          onToggle: (checked) => options.onToggleAccountWrites(account.id, checked),
        }),
        renderAdAccountFooterActions(h, account, options, saveDisabled),
      ),
    ],
    description: `Account ${account.id}`,
    key: account.id,
    title: account.name,
  });
};

const renderAdsOverviewTab = <M>(
  h: Html.H<M>,
  options: AdsViewOptions<M>,
  overviewTabs: readonly PealChartMetricTab<M>[],
  showDemoPlot: boolean,
  singleCurrency: string,
  currencyOfCampaign: (campaign: SampleAdCampaign) => string,
) =>
  h.div.class("space-y-5").children(
    PealAreaChart(h, {
      activeRange: options.chartRange,
      formatValue:
        options.activeMetric === "spend"
          ? (minorUnits) => formatMinorCurrency(minorUnits, singleCurrency)
          : formatInteger,
      hidePlot: !showDemoPlot,
      hoveredIndex: options.hoveredChartIndex,
      idPrefix: `paid-${options.activeMetric}`,
      onHoverPoint: options.onHoverChartPoint,
      onSelectRange: options.onSelectChartRange,
      points: showDemoPlot
        ? buildAdsSeries(options.campaigns, options.activeMetric, options.chartRange, true)
        : [],
      primaryColor: adsChartMetaByMetric[options.activeMetric].color,
      primaryLabel: "Meta Ads",
      secondaryColor: "#e3a800",
      secondaryLabel: secondaryNetworkSeriesLabel(options.campaigns),
      tabs: overviewTabs,
      title: showDemoPlot ? adsChartMetaByMetric[options.activeMetric].title : "Paid ads totals",
    }),
    options.campaigns.length === 0 &&
      PealEmptyState(h, {
        ...(options.onConnectAdNetwork !== undefined
          ? {
              action: renderConnectAdNetworkButtons(h, options.onConnectAdNetwork, {
                primaryFirst: true,
                showTikTok: options.tiktokAdsConfigured === true,
              }),
            }
          : {}),
        description: "Connect an ad account to view campaigns.",
        title: "No campaigns yet",
        variant: "campaigns",
      }),
    options.campaigns.length > 0 &&
      h.div
        .class("grid grid-cols-1 gap-4 lg:grid-cols-2")
        .children(
          options.campaigns.map((campaign) =>
            renderCampaignCard(h, campaign, currencyOfCampaign(campaign)),
          ),
        ),
  );

const renderAdsAccountsTab = <M>(h: Html.H<M>, options: AdsViewOptions<M>) =>
  h.div.class("space-y-4").children(
    options.accounts.length === 0 &&
      PealEmptyState(h, {
        ...(options.onConnectAdNetwork !== undefined
          ? {
              action: renderConnectAdNetworkButtons(h, options.onConnectAdNetwork, {
                primaryFirst: true,
                showTikTok: options.tiktokAdsConfigured === true,
              }),
            }
          : {}),
        description:
          "Ad accounts always connect in read-only mode with $0 spend caps until an owner enables writes.",
        title: "No ad accounts connected",
        variant: "adAccounts",
      }),
    options.accounts.length > 0 &&
      h.div
        .class("grid grid-cols-1 gap-4 md:grid-cols-2")
        .children(options.accounts.map((account) => renderAdAccountCard(h, account, options))),
  );

const renderAdsQueueTab = <M>(
  h: Html.H<M>,
  options: AdsViewOptions<M>,
  accountById: ReadonlyMap<string, SampleAdAccount>,
  remainingDays: number,
) =>
  options.proposals.length === 0
    ? PealEmptyState(h, {
        description: "Ad proposals from teammates and AI agents appear here for owner sign-off.",
        title: "No pending approvals",
        variant: "approvals",
      })
    : h.div
        .class("space-y-3")
        .children(
          options.proposals.map((proposal) =>
            renderProposalCard(
              h,
              proposal,
              accountById.get(proposal.adAccountId),
              remainingDays,
              options,
            ),
          ),
        );

const resolveSpendDetailLabel = (
  distinctCurrencies: readonly string[],
  distinctNetworks: readonly AdNetwork[],
): string => {
  if (distinctCurrencies.length > 1) {
    return `${String(distinctCurrencies.length)} currencies`;
  }

  if (distinctNetworks.length > 0) {
    return distinctNetworks.map((network) => adNetworkShortName[network]).join(" + ");
  }

  return "Connected networks";
};

const summarizeAdsView = <M>(options: AdsViewOptions<M>) => {
  const pendingCount = options.proposals.filter((p) => p.status === "pendingApproval").length;
  const accountById = new Map(options.accounts.map((acct) => [acct.id, acct]));
  const currencyOfCampaign = (campaign: SampleAdCampaign): string =>
    campaign.currency ?? accountById.get(campaign.adAccountId)?.currency ?? "USD";
  const spendEntries = options.campaigns.map((campaign) => ({
    amount: campaign.spendCents,
    currency: currencyOfCampaign(campaign),
  }));
  const distinctCurrencies = Array.from(
    new Set(spendEntries.map((entry) => entry.currency.trim().toUpperCase())),
  );
  const distinctNetworks = Array.from(new Set(options.campaigns.map((c) => c.network)));
  const firstKnownCurrency =
    options.accounts.find((acct) => acct.currency !== null)?.currency ?? "USD";
  const formattedTotalSpend = formatCurrencyMinorTotals(spendEntries, {
    emptyCurrency: firstKnownCurrency,
  });
  const totalClicks = options.campaigns.reduce((sum, c) => sum + c.clicks, 0);
  const totalConversions = options.campaigns.reduce((sum, c) => sum + c.conversions, 0);
  const metaAccount = options.accounts.find(
    (acct) => acct.network === "meta" && acct.status !== "disconnected",
  );
  const showDemoPlot = options.isDemoMode === true && distinctCurrencies.length <= 1;
  const singleCurrency =
    distinctCurrencies.length === 1 && distinctCurrencies[0] !== undefined
      ? distinctCurrencies[0]
      : firstKnownCurrency;

  const overviewTabs: readonly PealChartMetricTab<M>[] = [
    {
      active: options.activeMetric === "spend",
      color: "#9278f5",
      detail: resolveSpendDetailLabel(distinctCurrencies, distinctNetworks),
      id: "spend",
      label: "Spend",
      onSelect: options.onSelectMetric("spend"),
      value: formattedTotalSpend,
    },
    {
      active: options.activeMetric === "clicks",
      color: "#415eee",
      detail: "Attributed clicks",
      id: "clicks",
      label: "Clicks",
      onSelect: options.onSelectMetric("clicks"),
      value: formatCompactCount(totalClicks),
    },
    {
      active: options.activeMetric === "conversions",
      color: "#10b981",
      detail: "Conversion actions",
      id: "conversions",
      label: "Conversions",
      onSelect: options.onSelectMetric("conversions"),
      value: String(totalConversions),
    },
    {
      badge: pendingCount > 0 ? `${String(pendingCount)} open` : "Clear",
      color: "transparent",
      detail: "Owner approval",
      id: "queue",
      label: "Approvals",
      value: String(options.proposals.length),
    },
  ];

  return {
    accountById,
    currencyOfCampaign,
    metaAccount,
    overviewTabs,
    pendingCount,
    remainingDays: remainingDaysInCurrentUtcMonth(),
    showDemoPlot,
    singleCurrency,
  };
};

const renderAdsTabBar = <M>(h: Html.H<M>, options: AdsViewOptions<M>, pendingCount: number) => {
  const showConnectButtons =
    options.activeTab === "accounts" &&
    options.accounts.length > 0 &&
    options.onConnectAdNetwork !== undefined;

  return h.div.class("flex flex-wrap items-center justify-between gap-3").children(
    PealTabs(h, {
      active: options.activeTab,
      ariaLabel: "Ads sections",
      items: [
        { badge: String(options.campaigns.length), id: "overview", label: "Overview" },
        {
          ...(pendingCount > 0 ? { badge: String(pendingCount) } : {}),
          id: "queue",
          label: "Approvals",
        },
        { badge: String(options.accounts.length), id: "accounts", label: "Accounts" },
      ],
      onSelect: options.onSelectTab,
    }),
    showConnectButtons && options.onConnectAdNetwork !== undefined
      ? h.div.class("flex flex-wrap items-center gap-2").children(
          ...renderConnectAdNetworkButtons(h, options.onConnectAdNetwork, {
            primaryFirst: false,
            showTikTok: options.tiktokAdsConfigured === true,
          }),
        )
      : h.div.class("flex flex-wrap items-center gap-2").children(
          h.span.class("text-xs text-muted-foreground").children("Read-only by default"),
          options.activeTab === "overview" &&
            pendingCount > 0 &&
            PealButton(h, {
              children: [
                `Review ${String(pendingCount)} pending`,
                PealIcon(h, pealIcons.chevronRight, "h-3.5 w-3.5 shrink-0"),
              ],
              onPress: options.onSelectTab("queue"),
              size: "sm",
              variant: "ghost",
            }),
        ),
  );
};

/**
 * Calm 3-tab Ads Control Plane (`Overview`, `Approvals`, `Accounts`) with an integrated
 * metric-tabbed chart card (in demo mode) or live summary totals, explicit attribution windows,
 * owner-approved ad proposals, native-currency spend caps, live post-write verification, and 1-click rollback.
 */
export const AdsView = <M>(h: Html.H<M>, options: AdsViewOptions<M>) => {
  const summary = summarizeAdsView(options);

  return h.div
    .class("space-y-5")
    .children(
      options.boostPost !== null &&
        renderBoostCallout(h, options.boostPost, summary.metaAccount, options),
      renderAdsTabBar(h, options, summary.pendingCount),
      options.activeTab === "overview" &&
        renderAdsOverviewTab(
          h,
          options,
          summary.overviewTabs,
          summary.showDemoPlot,
          summary.singleCurrency,
          summary.currencyOfCampaign,
        ),
      options.activeTab === "queue" &&
        renderAdsQueueTab(h, options, summary.accountById, summary.remainingDays),
      options.activeTab === "accounts" && renderAdsAccountsTab(h, options),
    );
};
