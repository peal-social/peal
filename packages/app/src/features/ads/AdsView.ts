import type { AdNetwork } from "@peal/shared/Ads";
import { exceedsSpendCeiling } from "@peal/shared/Ads";
import type { PealAreaChartPoint, PealChartMetricTab } from "@peal/ui/app";
import {
  adNetworkMeta,
  formatCompactCount,
  formatInteger,
  formatUsdCents,
  PealAreaChart,
  PealBadge,
  PealButton,
  PealCallout,
  PealCard,
  PealEmptyState,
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
  const googleTotal = campaigns
    .filter((campaign) => campaign.network === "google")
    .reduce((sum, campaign) => sum + pick(campaign), 0);

  return labels.map((label, index) => {
    const share = (rawWeights[index] ?? 0) / weightSum;

    return {
      label,
      primary: Math.round(metaTotal * share),
      secondary: Math.round(googleTotal * share),
    };
  });
};

/**
 * Calm 3-tab Ads Control Plane (`Overview`, `Approvals`, `Accounts`) with an integrated
 * metric-tabbed chart card, explicit attribution windows, owner-approved ad proposals,
 * hard USD spend caps, live post-write verification, and 1-click rollback.
 */
export const AdsView = <M>(h: Html.H<M>, options: AdsViewOptions<M>) => {
  const pendingCount = options.proposals.filter((p) => p.status === "pendingApproval").length;
  const totalSpendCents = options.campaigns.reduce((sum, c) => sum + c.spendCents, 0);
  const totalClicks = options.campaigns.reduce((sum, c) => sum + c.clicks, 0);
  const totalConversions = options.campaigns.reduce((sum, c) => sum + c.conversions, 0);
  const hasMetaAccount = options.accounts.some(
    (acct) => acct.network === "meta" && acct.status !== "disconnected",
  );
  const remainingDays = remainingDaysInCurrentUtcMonth();

  const overviewTabs: readonly PealChartMetricTab<M>[] = [
    {
      active: options.activeMetric === "spend",
      color: "#9278f5",
      detail: "Meta + Google",
      id: "spend",
      label: "Spend",
      onSelect: options.onSelectMetric("spend"),
      value: formatUsdCents(totalSpendCents),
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
      color: "#e3a800",
      detail: "Owner approval",
      id: "queue",
      label: "Approvals",
      value: String(options.proposals.length),
    },
  ];

  return h.div.class("space-y-5").children(
    options.boostPost !== null &&
      (() => {
        const boostPost = options.boostPost;
        const primaryBoostAction = [];
        if (hasMetaAccount) {
          primaryBoostAction.push(
            PealButton(h, {
              children: ["Propose $50/day boost"],
              onPress: options.onCreateBoostProposal(boostPost.id),
              size: "sm",
              variant: "primary",
            }),
          );
        } else if (options.onConnectAdNetwork !== undefined) {
          primaryBoostAction.push(
            PealButton(h, {
              children: ["Connect Meta Ads"],
              onPress: options.onConnectAdNetwork("meta"),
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
          body: hasMetaAccount
            ? `Boost "${boostPost.title}" at $50/day for 5 days ($250 cap). Requires approval.`
            : `Connect a Meta Ads account under Accounts before proposing a boost for "${boostPost.title}".`,
          title: "Boost post",
          tone: hasMetaAccount ? "info" : "warning",
        });
      })(),
    h.div.class("flex flex-wrap items-center justify-between gap-3").children(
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
      h.span.class("text-xs text-muted-foreground").children("Read-only by default"),
    ),

    // Tab 1: Overview
    options.activeTab === "overview" &&
      h.div.class("space-y-5").children(
        PealAreaChart(h, {
          activeRange: options.chartRange,
          formatValue:
            options.activeMetric === "spend" ? (cents) => formatUsdCents(cents) : formatInteger,
          hoveredIndex: options.hoveredChartIndex,
          idPrefix: `paid-${options.activeMetric}`,
          onHoverPoint: options.onHoverChartPoint,
          onSelectRange: options.onSelectChartRange,
          points: buildAdsSeries(
            options.campaigns,
            options.activeMetric,
            options.chartRange,
            options.isDemoMode === true,
          ),
          primaryColor: adsChartMetaByMetric[options.activeMetric].color,
          primaryLabel: "Meta Ads",
          secondaryColor: "#e3a800",
          secondaryLabel: "Google Ads",
          tabs: overviewTabs,
          title: adsChartMetaByMetric[options.activeMetric].title,
        }),
        options.campaigns.length === 0 &&
          PealEmptyState(h, {
            ...(options.onConnectAdNetwork !== undefined
              ? {
                  action: [
                    PealButton(h, {
                      children: ["Connect Meta Ads"],
                      onPress: options.onConnectAdNetwork("meta"),
                      size: "sm",
                      variant: "primary",
                    }),
                    PealButton(h, {
                      children: ["Connect Google Ads"],
                      onPress: options.onConnectAdNetwork("google"),
                      size: "sm",
                      variant: "secondary",
                    }),
                    PealButton(h, {
                      children: ["Connect TikTok Ads"],
                      onPress: options.onConnectAdNetwork("tiktok"),
                      size: "sm",
                      variant: "secondary",
                    }),
                  ],
                }
              : {}),
            description: "Connect Meta Ads or Google Ads to view campaigns.",
            title: "No campaigns yet",
            variant: "campaigns",
          }),
        options.campaigns.length > 0 &&
          h.div.class("grid grid-cols-1 gap-4 lg:grid-cols-2").children(
            options.campaigns.map((campaign) =>
              PealCard(h, {
                action: [
                  PealBadge(h, {
                    label: adNetworkMeta[campaign.network].label,
                    tone: campaign.network === "meta" ? "lavender" : "yellow",
                  }),
                  PealBadge(h, {
                    label: campaign.status === "active" ? "Active" : "Paused",
                    tone: campaign.status === "active" ? "success" : "neutral",
                  }),
                ],
                children: [
                  h.div.class("space-y-4").children(
                    h.div
                      .class("grid grid-cols-2 gap-2.5 sm:grid-cols-4")
                      .children(
                        h.div
                          .class(
                            "rounded-xl border border-gray-200 bg-gray-50/80 p-3 dark:border-obsidian-700 dark:bg-obsidian-950/60",
                          )
                          .children(
                            h.p.class("text-[11px] text-muted-foreground").children("Spend"),
                            h.p
                              .class(
                                "mt-0.5 font-mono text-[13px] font-medium tabular-nums text-foreground",
                              )
                              .children(formatUsdCents(campaign.spendCents)),
                          ),
                        h.div
                          .class(
                            "rounded-xl border border-gray-200 bg-gray-50/80 p-3 dark:border-obsidian-700 dark:bg-obsidian-950/60",
                          )
                          .children(
                            h.p.class("text-[11px] text-muted-foreground").children("Daily budget"),
                            h.p
                              .class(
                                "mt-0.5 font-mono text-[13px] font-medium tabular-nums text-foreground",
                              )
                              .children(formatUsdCents(campaign.dailyBudgetCents)),
                          ),
                        h.div
                          .class(
                            "rounded-xl border border-gray-200 bg-gray-50/80 p-3 dark:border-obsidian-700 dark:bg-obsidian-950/60",
                          )
                          .children(
                            h.p.class("text-[11px] text-muted-foreground").children("Clicks"),
                            h.p
                              .class(
                                "mt-0.5 font-mono text-[13px] font-medium tabular-nums text-foreground",
                              )
                              .children(formatInteger(campaign.clicks)),
                          ),
                        h.div
                          .class(
                            "rounded-xl border border-gray-200 bg-gray-50/80 p-3 dark:border-obsidian-700 dark:bg-obsidian-950/60",
                          )
                          .children(
                            h.p.class("text-[11px] text-muted-foreground").children("Conversions"),
                            h.p
                              .class(
                                "mt-0.5 font-mono text-[13px] font-medium tabular-nums text-foreground",
                              )
                              .children(String(campaign.conversions)),
                          ),
                      ),
                    h.div.class("flex flex-wrap items-center gap-1.5 text-xs").children(
                      PealBadge(h, {
                        label: `Attribution: ${campaign.attributionWindow}`,
                        tone: "neutral",
                      }),
                      PealBadge(h, {
                        label: `Action: ${campaign.conversionAction}`,
                        tone: "neutral",
                      }),
                      campaign.linkedPostId !== null &&
                        PealBadge(h, {
                          label: `Linked post: ${campaign.linkedPostId}`,
                          tone: "lavender",
                        }),
                    ),
                  ),
                ],
                description: `${formatCompactCount(campaign.impressions)} paid impressions`,
                key: campaign.id,
                title: campaign.name,
              }),
            ),
          ),
      ),

    // Tab 2: Approvals Queue
    options.activeTab === "queue" &&
      options.proposals.length === 0 &&
      PealEmptyState(h, {
        description: "Ad proposals from teammates and AI agents appear here for owner sign-off.",
        title: "No pending approvals",
        variant: "approvals",
      }),
    options.activeTab === "queue" &&
      options.proposals.length > 0 &&
      h.div.class("space-y-3").children(
        options.proposals.map((proposal) => {
          const account = options.accounts.find((a) => a.id === proposal.adAccountId);
          const accountMissing = account === undefined;
          const accountReadOnly = account !== undefined && account.status !== "writesApproved";
          const isNonSpending =
            proposal.kind === "pauseCampaign" || proposal.kind === "addNegativeKeyword";
          const breachesCap =
            !isNonSpending &&
            account !== undefined &&
            exceedsSpendCeiling(
              {
                currency: "USD",
                dailyBudgetCapCents: account.dailyBudgetCapCents,
                monthlySpendCeilingCents: account.monthlySpendCeilingCents,
              },
              proposal.proposedDailyBudgetCents,
              account.currentMonthSpendCents,
              remainingDays,
            );
          const cannotApprove = accountMissing || accountReadOnly || breachesCap;

          return PealCard(h, {
            action: [
              PealBadge(h, {
                label: adNetworkMeta[proposal.network].label,
                tone: proposal.network === "meta" ? "lavender" : "yellow",
              }),
              PealBadge(h, {
                label: proposalLabel[proposal.status],
                tone: proposalTone[proposal.status],
              }),
            ],
            children: [
              h.div.class("space-y-3").children(
                h.div.class("flex flex-wrap items-center gap-2 text-xs").children(
                  PealBadge(h, {
                    label: `Proposed by ${proposal.proposedByLabel}`,
                    tone: proposal.proposedByKind === "agent" ? "lavender" : "neutral",
                  }),
                  h.span
                    .class("font-mono text-muted-foreground")
                    .children(
                      `${proposal.field}: ${proposal.currentValue} → ${proposal.proposedValue}`,
                    ),
                ),
                h.p
                  .class("text-[13px] leading-relaxed text-gray-700 dark:text-obsidian-300")
                  .children(proposal.rationale),
                account !== undefined &&
                  PealMeter(h, {
                    key: `cap-${proposal.id}`,
                    label: `Monthly spend ceiling (${account.name})`,
                    max: account.monthlySpendCeilingCents,
                    value: account.currentMonthSpendCents,
                    valueText: `${formatUsdCents(account.currentMonthSpendCents)} / ${formatUsdCents(account.monthlySpendCeilingCents)}`,
                  }),
                accountMissing &&
                  proposal.status === "pendingApproval" &&
                  PealCallout(h, {
                    body: "Connect the target ad account and configure spend caps under Accounts before approving.",
                    title: "Ad account not connected",
                    tone: "warning",
                  }),
                accountReadOnly &&
                  proposal.status === "pendingApproval" &&
                  PealCallout(h, {
                    body: "Enable writes under Accounts before approving.",
                    title: "Account is read-only",
                    tone: "warning",
                  }),
                !accountMissing &&
                  !accountReadOnly &&
                  breachesCap &&
                  proposal.status === "pendingApproval" &&
                  PealCallout(h, {
                    body: `Proposed daily budget (${formatUsdCents(proposal.proposedDailyBudgetCents)}/day) exceeds this account's hard spend ceiling (${String(remainingDays)} days left this month).`,
                    title: "Exceeds spend ceiling",
                    tone: "warning",
                  }),
                proposal.verificationNote !== null &&
                  h.p
                    .class("text-xs text-emerald-700 dark:text-emerald-400")
                    .children(`✓ ${proposal.verificationNote}`),
                h.div
                  .class(
                    "flex flex-wrap items-center justify-end gap-2 border-t border-border pt-3",
                  )
                  .children(
                    proposal.status === "pendingApproval" &&
                      PealButton(h, {
                        children: ["Reject"],
                        onPress: options.onRejectProposal(proposal.id),
                        size: "sm",
                        variant: "secondary",
                      }),
                    proposal.status === "pendingApproval" &&
                      PealButton(h, {
                        children: ["Approve"],
                        disabled: cannotApprove,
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
            description: `${proposal.kind} · ${proposal.targetRef}`,
            key: proposal.id,
            title: `${proposal.field}: ${proposal.currentValue} → ${proposal.proposedValue}`,
          });
        }),
      ),

    // Tab 3: Ad Accounts
    options.activeTab === "accounts" &&
      h.div.class("space-y-4").children(
        options.onConnectAdNetwork !== undefined &&
          h.div.class("flex flex-wrap items-center justify-end gap-2").children(
            PealButton(h, {
              children: ["Connect Meta Ads"],
              onPress: options.onConnectAdNetwork("meta"),
              size: "sm",
              variant: "secondary",
            }),
            PealButton(h, {
              children: ["Connect Google Ads"],
              onPress: options.onConnectAdNetwork("google"),
              size: "sm",
              variant: "secondary",
            }),
            PealButton(h, {
              children: ["Connect TikTok Ads"],
              onPress: options.onConnectAdNetwork("tiktok"),
              size: "sm",
              variant: "secondary",
            }),
          ),
        options.accounts.length === 0 &&
          PealEmptyState(h, {
            ...(options.onConnectAdNetwork !== undefined
              ? {
                  action: [
                    PealButton(h, {
                      children: ["Connect Meta Ads"],
                      onPress: options.onConnectAdNetwork("meta"),
                      size: "sm",
                      variant: "primary",
                    }),
                    PealButton(h, {
                      children: ["Connect Google Ads"],
                      onPress: options.onConnectAdNetwork("google"),
                      size: "sm",
                      variant: "secondary",
                    }),
                    PealButton(h, {
                      children: ["Connect TikTok Ads"],
                      onPress: options.onConnectAdNetwork("tiktok"),
                      size: "sm",
                      variant: "secondary",
                    }),
                  ],
                }
              : {}),
            description:
              "Ad accounts always connect in read-only mode with $0 spend caps until an owner enables writes.",
            title: "No ad accounts connected",
            variant: "adAccounts",
          }),
        options.accounts.length > 0 &&
          h.div.class("grid grid-cols-1 gap-4 md:grid-cols-2").children(
            options.accounts.map((account) => {
              const writesEnabled = account.status === "writesApproved";
              const dailyVal =
                options.dailyCapDrafts?.[account.id] ??
                String(Math.round(account.dailyBudgetCapCents / 100));
              const monthlyVal =
                options.monthlyCeilingDrafts?.[account.id] ??
                String(Math.round(account.monthlySpendCeilingCents / 100));

              return PealCard(h, {
                action: [
                  PealBadge(h, {
                    label: adNetworkMeta[account.network].label,
                    tone: account.network === "meta" ? "lavender" : "yellow",
                  }),
                  PealBadge(h, {
                    label: writesEnabled ? "Writes approved" : "Read-only",
                    tone: writesEnabled ? "blue" : "neutral",
                  }),
                ],
                children: [
                  h.div.class("space-y-4").children(
                    PealMeter(h, {
                      key: `acct-month-${account.id}`,
                      label: "Monthly ceiling",
                      max: Math.max(1, account.monthlySpendCeilingCents),
                      value: account.currentMonthSpendCents,
                      valueText: `${formatUsdCents(account.currentMonthSpendCents)} / ${formatUsdCents(account.monthlySpendCeilingCents)}`,
                    }),
                    h.p
                      .class("text-xs text-muted-foreground")
                      .children(
                        `Daily cap: ${formatUsdCents(account.dailyBudgetCapCents)}/day · ${account.currency}`,
                      ),
                    options.onChangeAccountDailyCap !== undefined &&
                      options.onChangeAccountMonthlyCeiling !== undefined &&
                      options.onSaveAccountCaps !== undefined &&
                      h.div.class("grid grid-cols-2 gap-2.5").children(
                        PealInput(h, {
                          id: `ad-daily-cap-${account.id}`,
                          label: `Daily cap (${account.currency})`,
                          onInput: (val) =>
                            options.onChangeAccountDailyCap?.(account.id, val) ??
                            options.onToggleAccountWrites(account.id, writesEnabled),
                          type: "number",
                          value: dailyVal,
                        }),
                        PealInput(h, {
                          id: `ad-monthly-cap-${account.id}`,
                          label: `Monthly ceiling (${account.currency})`,
                          onInput: (val) =>
                            options.onChangeAccountMonthlyCeiling?.(account.id, val) ??
                            options.onToggleAccountWrites(account.id, writesEnabled),
                          type: "number",
                          value: monthlyVal,
                        }),
                      ),
                    PealSwitch(h, {
                      align: "right",
                      checked: writesEnabled,
                      description:
                        "Owners can approve ad proposals within caps. Agents stay propose-only.",
                      label: "Allow approved writes",
                      name: `writes-${account.id}`,
                      onToggle: (checked) => options.onToggleAccountWrites(account.id, checked),
                    }),
                    (options.onSaveAccountCaps !== undefined ||
                      options.onDisconnectAdAccount !== undefined) &&
                      h.div
                        .class(
                          "flex flex-wrap items-center justify-end gap-2 border-t border-border pt-3",
                        )
                        .children(
                          options.onDisconnectAdAccount !== undefined &&
                            PealButton(h, {
                              children: ["Disconnect"],
                              onPress: options.onDisconnectAdAccount(account.id),
                              size: "sm",
                              variant: "ghost",
                            }),
                          options.onSaveAccountCaps !== undefined &&
                            PealButton(h, {
                              children: ["Save caps"],
                              onPress: options.onSaveAccountCaps(account.id),
                              size: "sm",
                              variant: "secondary",
                            }),
                        ),
                  ),
                ],
                description: account.id,
                key: account.id,
                title: account.name,
              });
            }),
          ),
      ),
  );
};
