import type { AdNetwork } from "@peal/shared/Ads";
import { AD_CHANGE_LABELS } from "@peal/shared/Ads";
import type { AnalyticsTimeSeries } from "@peal/shared/AnalyticsTimeSeries";
import type { PealAreaChartPoint, PealChartMetricTab } from "@peal/ui/app";
import {
  adNetworkMeta,
  cx,
  formatCompactCount,
  formatCurrencyMinorTotals,
  formatInteger,
  formatMinorCurrency,
  minorUnitsToInputString,
  pealAdNetworkLabel,
  pealAreaChart,
  pealBadge,
  pealButton,
  pealCallout,
  pealCard,
  pealEmptyState,
  pealIcon,
  pealIcons,
  pealInput,
  pealMeter,
  pealSwitch,
  pealTable,
  pealTableRowClass,
  pealTabs,
} from "@peal/ui/app";
import * as Array from "effect/Array";
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { buildChartDateLabels, remainingDaysInCurrentUtcMonth } from "../../app/AppHelpers.ts";
import type { ChartRange, PaidTrendMetric } from "../../state/AnalyticsTrend.ts";
import { paidTrendChart, trendGapNote } from "../../state/AnalyticsTrend.ts";
import type {
  SampleAdAccount,
  SampleAdCampaign,
  SampleChangeProposal,
  SamplePost,
} from "../../state/WorkspaceData.ts";
import type { AdAmountParseResult } from "./AdAmount.ts";
import { currencyInputStep, parseAdAmount } from "./AdAmount.ts";
import { formatAdToken, formatAttributionWindow } from "./AdCopy.ts";
import {
  resolveProposalBlocker,
  resolveProposalWarnings,
  setsNoBudget,
  UNKNOWN_CURRENCY_FIX,
} from "./AdProposalCheck.ts";
import type { BoostDraft, BoostDraftField } from "./BoostDraft.ts";
import { boostAccountOf, emptyBoostDraft } from "./BoostDraft.ts";
import { renderBoostForm } from "./BoostFormView.ts";

type AdsTab = "overview" | "queue" | "accounts";
type AdsChartRange = ChartRange;
type AdsMetricTab = PaidTrendMetric;

interface AdsViewOptions<M> {
  /** Says why there are no campaigns to list, or `null` once they have loaded. */
  readonly campaignsNotice?: View.Content<M, never> | null;
  readonly accounts: readonly SampleAdAccount[];
  readonly activeMetric: AdsMetricTab;
  readonly activeTab: AdsTab;
  /** What is typed in the boost form. */
  readonly boostDraft?: BoostDraft;
  readonly boostPost: SamplePost | null;
  readonly campaigns: readonly SampleAdCampaign[];
  readonly chartRange: AdsChartRange;
  readonly dailyCapDrafts?: Readonly<Record<string, string>>;
  readonly hoveredChartIndex: number | null;
  readonly isDemoMode?: boolean;
  readonly monthlyCeilingDrafts?: Readonly<Record<string, string>>;
  /** Now, which a boost starts from. */
  readonly nowMs?: number;
  readonly onApproveProposal: (proposalId: string) => M;
  readonly onChangeAccountDailyCap?: (accountId: string, dollars: string) => M;
  readonly onChangeAccountMonthlyCeiling?: (accountId: string, dollars: string) => M;
  readonly onChangeBoostDraft: (field: BoostDraftField, value: string) => M;
  readonly onConnectAdNetwork?: (network: AdNetwork) => M;
  readonly onCreateBoostProposal: (postId: string) => M;
  readonly onDisconnectAdAccount?: (accountId: string) => M;
  readonly onDismissBoostPrompt: M;
  readonly onHoverChartPoint: (index: number | null) => M;
  readonly onRejectProposal: (proposalId: string) => M;
  readonly onResolveOutcome: (proposalId: string, outcome: "applied" | "notApplied") => M;
  readonly onRollbackProposal: (proposalId: string) => M;
  readonly onSaveAccountCaps?: (accountId: string) => M;
  readonly onSelectChartRange: (range: AdsChartRange) => M;
  readonly onSelectMetric: (metric: AdsMetricTab) => M;
  readonly onSelectTab: (tab: AdsTab) => M;
  readonly onToggleAccountWrites: (accountId: string, enableWrites: boolean) => M;
  readonly proposals: readonly SampleChangeProposal[];
  readonly tiktokAdsConfigured?: boolean;
  /** Shown in place of the chart while its numbers load, or when they didn't. */
  readonly trendNotice?: View.Content<M, never> | null;
  /** The daily numbers, once they have loaded. */
  readonly trendSeries?: AnalyticsTimeSeries | null;
  readonly workspaceId?: string;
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
  outcomeUnknown: "yellow",
  pendingApproval: "yellow",
  rejected: "neutral",
  rolledBack: "neutral",
  verified: "success",
};

const proposalLabel: Readonly<Record<SampleChangeProposal["status"], string>> = {
  approved: "Approved",
  executing: "Executing",
  failed: "Failed",
  outcomeUnknown: "Outcome unknown",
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

const secondaryNetworkSeriesLabel = (campaigns: readonly SampleAdCampaign[]): string => {
  const nonMetaSet = new Set<AdNetwork>();
  for (const campaign of campaigns) {
    if (campaign.network !== "meta") {
      nonMetaSet.add(campaign.network);
    }
  }
  const nonMeta = [...nonMetaSet];
  if (Array.isReadonlyArrayEmpty(nonMeta)) {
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
): readonly PealAreaChartPoint[] => {
  const labels = buildChartDateLabels(range);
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

/** A cap someone hasn't touched keeps its value. */
const parseAdCapDraft = (
  draft: string | undefined,
  {
    currency,
    existingMinorUnits,
  }: { readonly currency: string; readonly existingMinorUnits: number },
): AdAmountParseResult =>
  draft === undefined
    ? { minorUnits: existingMinorUnits, ok: true }
    : parseAdAmount(draft, currency);

interface AdAccountCapValidation {
  readonly dailyError: string | null;
  readonly dailyResult: AdAmountParseResult | null;
  readonly dirty: boolean;
  readonly monthlyError: string | null;
  readonly monthlyResult: AdAmountParseResult | null;
  readonly valid: boolean;
}

/** Validates max daily budget and monthly ceiling drafts together against the account currency. */
export const validateAdAccountCapDrafts = (
  account: Pick<SampleAdAccount, "currency" | "dailyBudgetCapCents" | "monthlySpendCeilingCents">,
  {
    dailyDraft,
    monthlyDraft,
  }: { readonly dailyDraft: string | undefined; readonly monthlyDraft: string | undefined },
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

  const dailyResult = parseAdCapDraft(dailyDraft, {
    currency,
    existingMinorUnits: account.dailyBudgetCapCents,
  });
  const monthlyResult = parseAdCapDraft(monthlyDraft, {
    currency,
    existingMinorUnits: account.monthlySpendCeilingCents,
  });
  let dailyError: string | null = dailyResult.ok ? null : dailyResult.error;
  const monthlyError: string | null = monthlyResult.ok ? null : monthlyResult.error;

  if (dailyResult.ok && monthlyResult.ok && dailyResult.minorUnits > monthlyResult.minorUnits) {
    dailyError = "The max daily budget can't be above the monthly ceiling.";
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

  return pealMeter(h, {
    key: `cap-${proposalId}`,
    label: `Spent this month on ${account.name}`,
    max: Math.max(1, account.monthlySpendCeilingCents),
    value: account.currentMonthSpendCents,
    valueText: `${formatMinorCurrency(account.currentMonthSpendCents, account.currency)} / ${formatMinorCurrency(account.monthlySpendCeilingCents, account.currency)}`,
  });
};

const formatProposalAmount = (minorUnits: number, currency: string | null | undefined): string =>
  currency === null || currency === undefined
    ? `${formatInteger(minorUnits)} minor units (currency unknown)`
    : formatMinorCurrency(minorUnits, currency);

const STARTS_PAUSED: ReadonlySet<SampleChangeProposal["kind"]> = new Set([
  "boostOrganicPost",
  "createPausedCampaign",
]);

/** The server's figure, never the proposer's. Without one, it hasn't read the budget yet. */
const dailySpendDeltaLabel = (
  { estimatedDailySpendDeltaCents, kind }: SampleChangeProposal,
  currency: string | null | undefined,
): string => {
  if (estimatedDailySpendDeltaCents === undefined) {
    return "Not confirmed yet";
  }

  if (estimatedDailySpendDeltaCents === 0) {
    return STARTS_PAUSED.has(kind) ? "None until you resume it" : "No change";
  }

  return formatDailySpendDelta(estimatedDailySpendDeltaCents, currency);
};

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
      className: "flex items-center gap-1.5 text-sm text-emerald-700 dark:text-emerald-400",
      icon: pealIcons.check,
    };
  }

  if (status === "rolledBack") {
    return {
      className: "flex items-center gap-1.5 text-sm text-amber-700 dark:text-amber-400",
      icon: pealIcons.refreshCw,
    };
  }

  if (status === "failed") {
    return {
      className: "flex items-center gap-1.5 text-sm text-red-700 dark:text-red-400",
      icon: pealIcons.circleAlert,
    };
  }

  return {
    className: "flex items-center gap-1.5 text-sm text-muted-foreground",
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

const renderProposalFact = <M>(
  h: Html.H<M>,
  { label, value }: { readonly label: string; readonly value: string },
) =>
  h.div
    .class("min-w-0")
    .children(
      h.dt.class("text-sm text-gray-500 dark:text-obsidian-400").children(label),
      h.dd
        .class("mt-1 text-sm break-words tabular-nums text-gray-950 dark:text-white")
        .children(value),
    );

/** What the change does, from the values that run. */
const renderProposalFacts = <M>(
  h: Html.H<M>,
  proposal: SampleChangeProposal,
  currency: string | null | undefined,
) => {
  const writtenLabel = WRITTEN_VALUE_LABELS.get(proposal.kind);
  // A keyword doesn't touch the budget, so Peal doesn't read it for one.
  const touchesBudget = proposal.kind !== "addNegativeKeyword";

  return h.dl
    .class(
      cx(
        "grid grid-cols-1 gap-3",
        touchesBudget ? "sm:grid-cols-2 lg:grid-cols-4" : "sm:grid-cols-3",
      ),
    )
    .children(
      touchesBudget &&
        renderProposalFact(h, {
          label: "Daily budget now",
          value: currentBudgetLabel(proposal, currency),
        }),
      renderProposalFact(h, {
        label: "Daily budget after approval",
        value: approvedBudgetLabel(proposal, currency),
      }),
      touchesBudget &&
        renderProposalFact(h, {
          label: "Daily spend change",
          value: dailySpendDeltaLabel(proposal, currency),
        }),
      renderProposalFact(h, {
        label: "Applies to",
        value:
          proposal.targetName === undefined
            ? proposal.targetRef
            : `${proposal.targetName} (${proposal.targetRef})`,
      }),
      writtenLabel !== undefined &&
        renderProposalFact(h, { label: writtenLabel, value: proposal.proposedValue }),
    );
};

/** What went wrong, in the ad network's words, and what an owner can do about it. */
const renderProposalOutcome = <M>(
  h: Html.H<M>,
  { failureReason, id, lastRollbackError, network, status }: SampleChangeProposal,
  { onResolveOutcome }: AdsViewOptions<M>,
) => {
  if (status === "failed") {
    return pealCallout(h, {
      body: failureReason ?? "The ad network didn't say why.",
      title: "This change didn't go through",
      tone: "danger",
    });
  }

  if (status === "outcomeUnknown") {
    const networkLabel = adNetworkMeta[network].label;

    return pealCallout(h, {
      action: [
        pealButton(h, {
          children: ["It was applied"],
          onPress: onResolveOutcome(id, "applied"),
          size: "sm",
          variant: "secondary",
        }),
        pealButton(h, {
          children: ["It wasn't applied"],
          onPress: onResolveOutcome(id, "notApplied"),
          size: "sm",
          variant: "secondary",
        }),
      ],
      body: [
        ...(failureReason === null || failureReason === undefined ? [] : [failureReason]),
        `Peal can't tell whether this change ran. Check it in ${networkLabel}, then resolve the outcome here.`,
      ].join("\n"),
      title: "Resolve outcome",
      tone: "warning",
    });
  }

  return (
    status === "verified" &&
    lastRollbackError !== null &&
    lastRollbackError !== undefined &&
    pealCallout(h, {
      body: `${lastRollbackError}\nThe change is still live.`,
      title: "The last rollback failed",
      tone: "danger",
    })
  );
};

const renderProposalCard = <M>(
  h: Html.H<M>,
  proposal: SampleChangeProposal,
  account: SampleAdAccount | undefined,
  remainingDays: number,
  options: AdsViewOptions<M>,
) => {
  const isPending = proposal.status === "pendingApproval";
  const blocker = isPending ? resolveProposalBlocker(proposal, account) : null;
  const warnings =
    isPending && blocker === null ? resolveProposalWarnings(proposal, account, remainingDays) : [];
  const notices = blocker === null ? warnings : [blocker];
  const noticesId = `proposal-notices-${proposal.id}`;
  const currency = account?.currency;
  const approvedBudget = approvedBudgetLabel(proposal, currency);
  const noteStyle = verificationNoteStyle(proposal.status);

  return pealCard(h, {
    action: [
      pealBadge(h, {
        label: proposalLabel[proposal.status],
        tone: proposalTone[proposal.status],
      }),
    ],
    children: [
      h.div.class("space-y-6").children(
        h.p.class("max-w-prose text-sm text-gray-950 dark:text-white").children(proposal.rationale),
        renderProposalFacts(h, proposal, currency),
        renderProposalSpendMeter(h, proposal.id, account),
        notices.length > 0 &&
          h.div
            .attr("id", noticesId)
            .class("space-y-3")
            .children(
              ...notices.map(({ body, title }) => pealCallout(h, { body, title, tone: "warning" })),
            ),
        renderProposalOutcome(h, proposal, options),
        proposal.verificationNote !== null &&
          h.p
            .class(noteStyle.className)
            .children(
              pealIcon(h, noteStyle.icon, "h-3.5 w-3.5 shrink-0"),
              proposal.verificationNote,
            ),
        h.div.class("flex flex-wrap items-center justify-end gap-2").children(
          isPending &&
            pealButton(h, {
              children: ["Reject"],
              onPress: options.onRejectProposal(proposal.id),
              size: "sm",
              variant: "secondary",
            }),
          isPending &&
            pealButton(h, {
              ...(notices.length > 0 ? { ariaDescribedBy: noticesId } : {}),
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
            pealButton(h, {
              children: ["Rollback"],
              onPress: options.onRollbackProposal(proposal.id),
              size: "sm",
              variant: "secondary",
            }),
        ),
      ),
    ],
    description: `${adNetworkMeta[proposal.network].label} · Proposed by ${proposal.proposedByLabel}`,
    key: proposal.id,
    title: AD_CHANGE_LABELS[proposal.kind],
  });
};

const renderConnectAdNetworkButtons = <M>(
  h: Html.H<M>,
  onConnectAdNetwork: (network: AdNetwork) => M,
  options: { readonly showTikTok: boolean },
) => [
  pealButton(h, {
    children: ["Connect Meta Ads"],
    onPress: onConnectAdNetwork("meta"),
    size: "sm",
    variant: "secondary",
  }),
  pealButton(h, {
    children: ["Connect Google Ads"],
    onPress: onConnectAdNetwork("google"),
    size: "sm",
    variant: "secondary",
  }),
  ...(options.showTikTok
    ? [
        pealButton(h, {
          children: ["Connect TikTok Ads"],
          onPress: onConnectAdNetwork("tiktok"),
          size: "sm",
          variant: "secondary",
        }),
      ]
    : []),
];

const campaignGridClass = (showBudget: boolean): string =>
  showBudget
    ? "md:grid-cols-[minmax(0,1fr)_7rem_5rem_6rem_3.5rem_6rem] xl:grid-cols-[minmax(0,1fr)_8rem_7rem_7rem_5rem_7rem]"
    : "md:grid-cols-[minmax(0,1fr)_7rem_5rem_3.5rem_6rem] xl:grid-cols-[minmax(0,1fr)_8rem_7rem_5rem_7rem]";

const renderCampaignFigure = <M>(
  h: Html.H<M>,
  { mobileLabel, value }: { readonly mobileLabel: string; readonly value: string },
) =>
  h.div
    .class("tabular-nums md:text-right")
    .children(
      value,
      h.span.class("text-gray-500 md:hidden dark:text-obsidian-400").children(` ${mobileLabel}`),
    );

const CAMPAIGN_STATUS_LABELS: ReadonlyMap<string, string> = new Map([
  ["active", "Active"],
  ["archived", "Archived"],
  ["ended", "Ended"],
  ["paused", "Paused"],
]);

/** Nothing for a campaign whose state the network didn't give. */
const campaignStatusLabels = ({ status }: SampleAdCampaign): readonly string[] => {
  const label = CAMPAIGN_STATUS_LABELS.get(status ?? "");

  return label === undefined ? [] : [label];
};

/** One row per campaign. The line under the name says how its conversions are counted. */
const renderCampaignTable = <M>(
  h: Html.H<M>,
  campaigns: readonly SampleAdCampaign[],
  currencyOfCampaign: (campaign: SampleAdCampaign) => string,
) => {
  const showBudget = campaigns.some((campaign) => (campaign.dailyBudgetCents ?? null) !== null);
  const gridClassName = campaignGridClass(showBudget);

  return pealTable(h, {
    children: campaigns.map((campaign) => {
      const currency = currencyOfCampaign(campaign);
      const dailyBudgetCents = campaign.dailyBudgetCents ?? null;

      return h.div
        .key(campaign.id)
        .class(pealTableRowClass(gridClassName))
        .children(
          h.div.class("min-w-0 max-md:w-full").children(
            h.p
              .attr("title", campaign.name === campaign.id ? undefined : campaign.id)
              .class("line-clamp-2 font-medium text-gray-950 dark:text-white")
              .children(campaign.name),
            h.p.class("text-gray-500 dark:text-obsidian-400").children(
              [
                ...campaignStatusLabels(campaign),
                formatAdToken(campaign.conversionAction),
                // The network counted conversions its own way, whatever window was asked for.
                campaign.attributionWindowSource === "network_default"
                  ? "Network default"
                  : formatAttributionWindow(campaign.attributionWindow),
              ].join(" · "),
            ),
          ),
          pealAdNetworkLabel(h, { network: campaign.network }),
          renderCampaignFigure(h, {
            mobileLabel: "spent",
            value: formatMinorCurrency(campaign.spendCents, currency),
          }),
          showBudget &&
            renderCampaignFigure(h, {
              mobileLabel: "a day",
              value:
                dailyBudgetCents === null ? "–" : formatMinorCurrency(dailyBudgetCents, currency),
            }),
          renderCampaignFigure(h, { mobileLabel: "clicks", value: formatInteger(campaign.clicks) }),
          renderCampaignFigure(h, {
            mobileLabel: "conversions",
            value: formatInteger(campaign.conversions),
          }),
        );
    }),
    columns: [
      { label: "Campaign" },
      { label: "Network" },
      { align: "right", label: "Spend" },
      ...(showBudget ? [{ align: "right" as const, label: "Daily budget" }] : []),
      { align: "right", label: "Clicks" },
      { align: "right", label: "Conversions" },
    ],
    gridClassName,
  });
};

const renderAdAccountSpendOverview = <M>(h: Html.H<M>, account: SampleAdAccount) => {
  const accountCurrency = account.currency;
  if (accountCurrency === null) {
    return pealCallout(h, {
      body: UNKNOWN_CURRENCY_FIX,
      title: "Currency unknown",
      tone: "warning",
    });
  }

  return pealMeter(h, {
    key: `acct-month-${account.id}`,
    label: "Spent this month",
    max: Math.max(1, account.monthlySpendCeilingCents),
    value: account.currentMonthSpendCents,
    valueText: `${formatMinorCurrency(account.currentMonthSpendCents, accountCurrency)} / ${formatMinorCurrency(account.monthlySpendCeilingCents, accountCurrency)}`,
  });
};

/** The cap holds for each campaign or ad set on its own, so its name says so. */
const MAX_DAILY_BUDGET_LABEL = "Max daily budget per target";

const resolveAdAccountCapFieldState = <M>(account: SampleAdAccount, options: AdsViewOptions<M>) => {
  const currency = account.currency;
  if (currency === null) {
    return {
      capStep: "1",
      currencyUnknown: true,
      dailyLabel: MAX_DAILY_BUDGET_LABEL,
      dailyVal: "",
      monthlyLabel: "Monthly ceiling",
      monthlyVal: "",
    };
  }

  return {
    capStep: currencyInputStep(currency),
    currencyUnknown: false,
    dailyLabel: `${MAX_DAILY_BUDGET_LABEL} (${currency})`,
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

  return h.div.class("grid grid-cols-1 gap-2.5 sm:max-md:grid-cols-2 xl:grid-cols-2").children(
    pealInput(h, {
      disabled: fields.currencyUnknown,
      error: capValidation.dailyError,
      hint: "No single campaign or ad set may go above it.",
      id: `ad-daily-cap-${account.id}`,
      label: fields.dailyLabel,
      min: "0",
      onInput: (value) => onDaily(account.id, value),
      step: fields.capStep,
      type: "number",
      value: fields.dailyVal,
    }),
    pealInput(h, {
      disabled: fields.currencyUnknown,
      error: capValidation.monthlyError,
      id: `ad-monthly-cap-${account.id}`,
      label: fields.monthlyLabel,
      min: "0",
      onInput: (value) => onMonthly(account.id, value),
      step: fields.capStep,
      type: "number",
      value: fields.monthlyVal,
    }),
  );
};

const renderAdAccountFooterActions = <M>(
  h: Html.H<M>,
  account: SampleAdAccount,
  options: AdsViewOptions<M>,
  save: { readonly disabled: boolean; readonly visible: boolean },
) => {
  const showDisconnect = options.onDisconnectAdAccount !== undefined;
  const showSave = save.visible && options.onSaveAccountCaps !== undefined;
  if (!showDisconnect && !showSave) {
    return false;
  }

  return h.div.class("flex flex-wrap items-center justify-end gap-2").children(
    showDisconnect &&
      options.onDisconnectAdAccount !== undefined &&
      pealButton(h, {
        children: ["Disconnect"],
        onPress: options.onDisconnectAdAccount(account.id),
        size: "sm",
        variant: "ghost",
      }),
    showSave &&
      options.onSaveAccountCaps !== undefined &&
      pealButton(h, {
        children: ["Save caps"],
        disabled: save.disabled,
        onPress: options.onSaveAccountCaps(account.id),
        size: "sm",
        variant: "primary",
      }),
  );
};

/** Google writes its account ids as 123-456-7890. */
const formatExternalAccountId = (network: AdNetwork, accountId: string): string =>
  network === "google" ? accountId.replace(/^(\d{3})(\d{3})(\d{4})$/u, "$1-$2-$3") : accountId;

/** The id people know from the ad network, and the manager account Peal goes through. */
const accountSubtitle = ({
  externalAccountId,
  loginCustomerId,
  network,
}: SampleAdAccount): string => {
  const isManaged =
    loginCustomerId !== undefined &&
    loginCustomerId !== "" &&
    loginCustomerId !== externalAccountId;

  return [
    adNetworkMeta[network].label,
    ...(externalAccountId === undefined
      ? []
      : [formatExternalAccountId(network, externalAccountId)]),
    ...(isManaged ? [`via MCC ${formatExternalAccountId(network, loginCustomerId)}`] : []),
  ].join(" · ");
};

const renderAdAccountCard = <M>(
  h: Html.H<M>,
  account: SampleAdAccount,
  options: AdsViewOptions<M>,
) => {
  const writesEnabled = account.status === "writesApproved";
  const currencyUnknown = account.currency === null;
  const capValidation = validateAdAccountCapDrafts(account, {
    dailyDraft: options.dailyCapDrafts?.[account.id],
    monthlyDraft: options.monthlyCeilingDrafts?.[account.id],
  });

  return pealCard(h, {
    children: [
      h.div.class("space-y-6").children(
        renderAdAccountSpendOverview(h, account),
        renderAdAccountCapInputs(h, account, options, capValidation),
        pealSwitch(h, {
          align: "right",
          checked: writesEnabled,
          description: "Owners approve each change, up to these caps.",
          disabled: currencyUnknown,
          label: "Allow changes",
          name: `writes-${account.id}`,
          onToggle: (checked) => options.onToggleAccountWrites(account.id, checked),
        }),
        renderAdAccountFooterActions(h, account, options, {
          disabled: !capValidation.dirty,
          visible:
            capValidation.dirty ||
            capValidation.dailyError !== null ||
            capValidation.monthlyError !== null,
        }),
      ),
    ],
    description: accountSubtitle(account),
    key: account.id,
    title: account.name,
  });
};

interface AdsTrend<M> {
  readonly currency?: string;
  readonly placeholder: View.Content<M, never> | null;
  readonly points: readonly PealAreaChartPoint[];
  readonly primaryLabel: string;
  readonly secondaryLabel?: string;
}

const networksLabel = (networks: readonly AdNetwork[]): string => {
  const [only] = networks;

  return networks.length === 1 && only !== undefined
    ? adNetworkMeta[only].label
    : networks.map((network) => adNetworkShortName[network]).join(" + ");
};

const adsTrendNote = (
  chart: Parameters<typeof trendGapNote>[0],
  { currencies, metric }: { readonly currencies: readonly string[]; readonly metric: AdsMetricTab },
): string | null =>
  metric === "spend" && currencies.length > 1
    ? `Your ad accounts spend in ${currencies.join(" and ")}, so their spend has no single line.`
    : trendGapNote(chart);

/** The line to draw, or what stands in for it: still loading, didn't load, or nothing to add up. */
const resolveAdsTrend = <M>(h: Html.H<M>, options: AdsViewOptions<M>): AdsTrend<M> => {
  const trendSeries = options.trendSeries ?? null;
  const paid = trendSeries?.paid ?? null;
  if (trendSeries === null || paid === null) {
    return { placeholder: options.trendNotice ?? null, points: [], primaryLabel: "" };
  }

  const { currencies, networks, ...chart } = paidTrendChart(paid, {
    from: trendSeries.from,
    metric: options.activeMetric,
    to: trendSeries.to,
  });
  const note = adsTrendNote(chart, { currencies, metric: options.activeMetric });

  return {
    ...(currencies.length === 1 && currencies[0] !== undefined ? { currency: currencies[0] } : {}),
    placeholder:
      note === null
        ? null
        : h.p.class("text-sm text-gray-500 dark:text-obsidian-400").children(note),
    points: chart.points,
    primaryLabel: networksLabel(networks[0]),
    ...(Array.isReadonlyArrayNonEmpty(networks[1])
      ? { secondaryLabel: networksLabel(networks[1]) }
      : {}),
  };
};

const renderAdsChart = <M>(
  h: Html.H<M>,
  options: AdsViewOptions<M>,
  {
    currency,
    overviewTabs,
    showDemoPlot,
  }: {
    readonly currency: string;
    readonly overviewTabs: readonly PealChartMetricTab<M>[];
    readonly showDemoPlot: boolean;
  },
) => {
  const {
    currency: trendCurrency,
    placeholder,
    ...trend
  } = showDemoPlot
    ? {
        currency: undefined,
        placeholder: null,
        points: buildAdsSeries(options.campaigns, options.activeMetric, options.chartRange),
        primaryLabel: "Meta Ads",
        secondaryLabel: secondaryNetworkSeriesLabel(options.campaigns),
      }
    : resolveAdsTrend(h, options);
  // Without a trend to load, there is nothing to hold a place for.
  const hidePlot = placeholder === null && Array.isReadonlyArrayEmpty(trend.points);

  return pealAreaChart(h, {
    ...trend,
    activeRange: options.chartRange,
    formatValue:
      options.activeMetric === "spend"
        ? (minorUnits) => formatMinorCurrency(minorUnits, trendCurrency ?? currency)
        : formatInteger,
    hidePlot,
    hoveredIndex: options.hoveredChartIndex,
    idPrefix: `paid-${options.activeMetric}`,
    onHoverPoint: options.onHoverChartPoint,
    onSelectRange: options.onSelectChartRange,
    ...(placeholder === null ? {} : { placeholder }),
    primaryColor: adsChartMetaByMetric[options.activeMetric].color,
    secondaryColor: "#e3a800",
    tabs: overviewTabs,
    title: hidePlot ? "Paid ads totals" : adsChartMetaByMetric[options.activeMetric].title,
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
  h.div.class("space-y-8").children(
    Array.isReadonlyArrayNonEmpty(options.campaigns) &&
      renderAdsChart(h, options, { currency: singleCurrency, overviewTabs, showDemoPlot }),
    Array.isReadonlyArrayEmpty(options.campaigns) && (options.campaignsNotice ?? null),
    Array.isReadonlyArrayEmpty(options.campaigns) &&
      (options.campaignsNotice ?? null) === null &&
      pealEmptyState(h, {
        ...(Array.isReadonlyArrayEmpty(options.accounts) && options.onConnectAdNetwork !== undefined
          ? {
              action: renderConnectAdNetworkButtons(h, options.onConnectAdNetwork, {
                showTikTok: options.tiktokAdsConfigured === true,
              }),
            }
          : {}),
        description: Array.match(options.accounts, {
          onEmpty: () => "Connect an ad account to see its campaigns.",
          onNonEmpty: () =>
            "Peal lists an account's campaigns after its next sync. That can take up to 30 minutes.",
        }),
        title: "No campaigns yet",
        icon: pealIcons.megaphone,
      }),
    Array.isReadonlyArrayNonEmpty(options.campaigns) &&
      renderCampaignTable(h, options.campaigns, currencyOfCampaign),
  );

const renderAdsAccountsTab = <M>(h: Html.H<M>, options: AdsViewOptions<M>) =>
  h.div.class("space-y-4").children(
    Array.isReadonlyArrayEmpty(options.accounts) &&
      pealEmptyState(h, {
        ...(options.onConnectAdNetwork !== undefined
          ? {
              action: renderConnectAdNetworkButtons(h, options.onConnectAdNetwork, {
                showTikTok: options.tiktokAdsConfigured === true,
              }),
            }
          : {}),
        description: "A new ad account is read-only until an owner allows changes.",
        title: "No ad accounts yet",
        icon: pealIcons.megaphone,
      }),
    Array.isReadonlyArrayNonEmpty(options.accounts) &&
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
  Array.match(options.proposals, {
    onEmpty: () =>
      pealEmptyState(h, {
        description: "Changes proposed by your team or an agent wait here for an owner.",
        title: "Nothing to approve",
        icon: pealIcons.circleCheck,
      }),
    onNonEmpty: () =>
      h.div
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
        ),
  });

const summarizeAdsView = <M>(options: AdsViewOptions<M>) => {
  const pendingCount = options.proposals.filter(
    (proposal) => proposal.status === "pendingApproval",
  ).length;
  const accountById = new Map(options.accounts.map((account) => [account.id, account]));
  const currencyOfCampaign = (campaign: SampleAdCampaign): string =>
    campaign.currency ?? accountById.get(campaign.adAccountId)?.currency ?? "USD";
  const spendEntries = options.campaigns.map((campaign) => ({
    amount: campaign.spendCents,
    currency: currencyOfCampaign(campaign),
  }));
  const distinctCurrencies = globalThis.Array.from(
    new Set(spendEntries.map((entry) => entry.currency.trim().toUpperCase())),
  );
  const firstKnownCurrency =
    options.accounts.find((account) => account.currency !== null)?.currency ?? "USD";
  const formattedTotalSpend = formatCurrencyMinorTotals(spendEntries, {
    emptyCurrency: firstKnownCurrency,
  });
  const totalClicks = options.campaigns.reduce((sum, campaign) => sum + campaign.clicks, 0);
  const totalConversions = options.campaigns.reduce(
    (sum, campaign) => sum + campaign.conversions,
    0,
  );
  const showDemoPlot = options.isDemoMode === true && distinctCurrencies.length <= 1;
  const singleCurrency =
    distinctCurrencies.length === 1 && distinctCurrencies[0] !== undefined
      ? distinctCurrencies[0]
      : firstKnownCurrency;

  const overviewTabs: readonly PealChartMetricTab<M>[] = [
    { id: "spend" as const, label: "Spend", value: formattedTotalSpend },
    { id: "clicks" as const, label: "Clicks", value: formatCompactCount(totalClicks) },
    { id: "conversions" as const, label: "Conversions", value: formatInteger(totalConversions) },
  ].map((tab) => ({
    ...tab,
    active: options.activeMetric === tab.id,
    onSelect: options.onSelectMetric(tab.id),
  }));

  return {
    accountById,
    currencyOfCampaign,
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
    Array.isReadonlyArrayNonEmpty(options.accounts) &&
    options.onConnectAdNetwork !== undefined;

  return h.div.class("flex flex-wrap items-center justify-between gap-3").children(
    pealTabs(h, {
      active: options.activeTab,
      ariaLabel: "Ads sections",
      items: [
        { id: "overview", label: "Overview" },
        {
          ...(pendingCount > 0 ? { badge: String(pendingCount) } : {}),
          id: "queue",
          label: "Approvals",
        },
        { id: "accounts", label: "Accounts" },
      ],
      onSelect: options.onSelectTab,
    }),
    showConnectButtons &&
      options.onConnectAdNetwork !== undefined &&
      h.div.class("flex flex-wrap items-center gap-2").children(
        ...renderConnectAdNetworkButtons(h, options.onConnectAdNetwork, {
          showTikTok: options.tiktokAdsConfigured === true,
        }),
      ),
  );
};

/** Ads: totals and campaigns, changes waiting for an owner, and the accounts with their caps. */
export const adsView = <M>(h: Html.H<M>, options: AdsViewOptions<M>) => {
  const summary = summarizeAdsView(options);

  return h.div.class("space-y-6").children(
    options.boostPost !== null &&
      renderBoostForm(h, {
        account: boostAccountOf({ adAccounts: options.accounts }),
        draft: options.boostDraft ?? emptyBoostDraft,
        nowMs: options.nowMs ?? 0,
        onCancel: options.onDismissBoostPrompt,
        onChange: options.onChangeBoostDraft,
        onConnectAdNetwork: options.onConnectAdNetwork,
        onOpenAccounts: options.onSelectTab("accounts"),
        onSubmit: options.onCreateBoostProposal(options.boostPost.id),
        post: options.boostPost,
        workspaceId: options.workspaceId ?? "",
      }),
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
