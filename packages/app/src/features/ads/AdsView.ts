import { exceedsSpendCeiling } from "@peal/shared/Ads";
import type { PealAreaChartPoint } from "@peal/ui/app";
import {
  adNetworkMeta,
  formatCompactCount,
  formatUsdCents,
  PealAreaChart,
  PealBadge,
  PealButton,
  PealCallout,
  PealCard,
  PealEmptyState,
  PealMeter,
  PealStatCard,
  PealSwitch,
  PealTabs,
} from "@peal/ui/app";
import type { Html } from "effect/ui/html";
import type {
  SampleAdAccount,
  SampleAdCampaign,
  SampleChangeProposal,
  SamplePost,
} from "../../state/WorkspaceData.ts";

export type AdsTab = "overview" | "queue" | "accounts";
export type AdsChartRange = "7d" | "14d" | "30d";

export interface AdsViewOptions<M> {
  readonly accounts: readonly SampleAdAccount[];
  readonly activeTab: AdsTab;
  readonly boostPost: SamplePost | null;
  readonly campaigns: readonly SampleAdCampaign[];
  readonly chartRange: AdsChartRange;
  readonly hoveredChartIndex: number | null;
  readonly onApproveProposal: (proposalId: string) => M;
  readonly onCreateBoostProposal: (postId: string) => M;
  readonly onDismissBoostPrompt: M;
  readonly onHoverChartPoint: (index: number | null) => M;
  readonly onRejectProposal: (proposalId: string) => M;
  readonly onRollbackProposal: (proposalId: string) => M;
  readonly onSelectChartRange: (range: AdsChartRange) => M;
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

const paidSpendTrend30d: readonly PealAreaChartPoint[] = [
  { label: "Nov 18", primary: 9800, secondary: 6200 },
  { label: "Nov 21", primary: 10_400, secondary: 6800 },
  { label: "Nov 24", primary: 11_100, secondary: 7100 },
  { label: "Nov 27", primary: 10_800, secondary: 7900 },
  { label: "Nov 30", primary: 11_600, secondary: 8200 },
  { label: "Dec 02", primary: 12_100, secondary: 8700 },
  { label: "Dec 04", primary: 11_900, secondary: 9100 },
  { label: "Dec 06", primary: 12_400, secondary: 8900 },
  { label: "Dec 08", primary: 12_800, secondary: 9400 },
  { label: "Dec 10", primary: 12_200, secondary: 9600 },
  { label: "Dec 12", primary: 13_100, secondary: 9800 },
  { label: "Dec 14", primary: 12_900, secondary: 9500 },
];

const sliceSpendTrend = (range: AdsChartRange): readonly PealAreaChartPoint[] => {
  if (range === "7d") {
    return paidSpendTrend30d.slice(-6);
  }

  if (range === "14d") {
    return paidSpendTrend30d.slice(-9);
  }

  return paidSpendTrend30d;
};

/**
 * Calm 3-tab Ads Control Plane (`Overview`, `Change Sheet Queue`, `Ad Accounts`):
 * read-only by default, explicit attribution windows, human-owner Change Sheet approvals,
 * hard USD spend caps, live post-write verification, and 1-click rollback.
 */
export const AdsView = <M>(h: Html.H<M>, options: AdsViewOptions<M>) => {
  const pendingCount = options.proposals.filter((p) => p.status === "pendingApproval").length;
  const totalSpendCents = options.campaigns.reduce((sum, c) => sum + c.spendCents, 0);
  const totalClicks = options.campaigns.reduce((sum, c) => sum + c.clicks, 0);
  const totalConversions = options.campaigns.reduce((sum, c) => sum + c.conversions, 0);

  return h.div.class("space-y-6").children(
    options.boostPost !== null &&
      PealCallout(h, {
        action: [
          PealButton(h, {
            children: ["Propose $50/day boost"],
            onPress: options.onCreateBoostProposal(options.boostPost.id),
            size: "sm",
            variant: "primary",
          }),
          PealButton(h, {
            children: ["Cancel"],
            onPress: options.onDismissBoostPrompt,
            size: "sm",
            variant: "ghost",
          }),
        ],
        body: `Boost "${options.boostPost.title}" at $50/day for 5 days ($250 cap). Requires approval.`,
        title: "Boost post",
        tone: "info",
      }),
    h.div.class("flex flex-wrap items-center justify-between gap-3").children(
      PealTabs(h, {
        active: options.activeTab,
        ariaLabel: "Ads sections",
        items: [
          { badge: String(options.campaigns.length), id: "overview", label: "Overview" },
          {
            ...(pendingCount > 0 ? { badge: String(pendingCount) } : {}),
            id: "queue",
            label: "Change Sheets",
          },
          { badge: String(options.accounts.length), id: "accounts", label: "Accounts" },
        ],
        onSelect: options.onSelectTab,
      }),
      h.span.class("text-xs text-zinc-500 dark:text-zinc-400").children("Read-only by default"),
    ),

    // Tab 1: Overview
    options.activeTab === "overview" &&
      h.div.class("space-y-6").children(
        h.div.class("grid grid-cols-2 gap-3 lg:grid-cols-4").children(
          PealStatCard(h, {
            footnote: "Meta + Google",
            key: "ads-spend",
            label: "Spend",
            value: formatUsdCents(totalSpendCents),
          }),
          PealStatCard(h, {
            footnote: "Attributed clicks",
            key: "ads-clicks",
            label: "Clicks",
            value: formatCompactCount(totalClicks),
          }),
          PealStatCard(h, {
            footnote: "Conversion actions",
            key: "ads-conversions",
            label: "Conversions",
            value: String(totalConversions),
          }),
          PealStatCard(h, {
            delta: pendingCount > 0 ? `${String(pendingCount)} open` : "Clear",
            footnote: "Owner approval",
            key: "ads-queue",
            label: "Change Sheets",
            value: String(options.proposals.length),
          }),
        ),
        PealAreaChart(h, {
          activeRange: options.chartRange,
          description: "Meta and Google daily spend",
          formatValue: (cents) => formatUsdCents(cents),
          hoveredIndex: options.hoveredChartIndex,
          idPrefix: "paid-spend",
          onHoverPoint: options.onHoverChartPoint,
          onSelectRange: options.onSelectChartRange,
          points: sliceSpendTrend(options.chartRange),
          primaryColor: "#9278f5",
          primaryLabel: "Meta Ads",
          secondaryColor: "#e3a800",
          secondaryLabel: "Google Ads",
          title: "Daily spend",
        }),
        options.campaigns.length === 0 &&
          PealEmptyState(h, {
            description: "Connect Meta Ads or Google Ads to view campaigns.",
            title: "No campaigns yet",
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
                            "rounded-lg border border-zinc-100 bg-zinc-50/70 p-2.5 dark:border-zinc-800 dark:bg-zinc-950/60",
                          )
                          .children(
                            h.p
                              .class("text-[11px] text-zinc-500 dark:text-zinc-400")
                              .children("Spend"),
                            h.p
                              .class(
                                "mt-0.5 font-mono text-[13px] font-medium text-zinc-950 dark:text-zinc-50 tabular-nums",
                              )
                              .children(formatUsdCents(campaign.spendCents)),
                          ),
                        h.div
                          .class(
                            "rounded-lg border border-zinc-100 bg-zinc-50/70 p-2.5 dark:border-zinc-800 dark:bg-zinc-950/60",
                          )
                          .children(
                            h.p
                              .class("text-[11px] text-zinc-500 dark:text-zinc-400")
                              .children("Daily budget"),
                            h.p
                              .class(
                                "mt-0.5 font-mono text-[13px] font-medium text-zinc-950 dark:text-zinc-50 tabular-nums",
                              )
                              .children(formatUsdCents(campaign.dailyBudgetCents)),
                          ),
                        h.div
                          .class(
                            "rounded-lg border border-zinc-100 bg-zinc-50/70 p-2.5 dark:border-zinc-800 dark:bg-zinc-950/60",
                          )
                          .children(
                            h.p
                              .class("text-[11px] text-zinc-500 dark:text-zinc-400")
                              .children("Clicks"),
                            h.p
                              .class(
                                "mt-0.5 font-mono text-[13px] font-medium text-zinc-950 dark:text-zinc-50 tabular-nums",
                              )
                              .children(String(campaign.clicks)),
                          ),
                        h.div
                          .class(
                            "rounded-lg border border-zinc-100 bg-zinc-50/70 p-2.5 dark:border-zinc-800 dark:bg-zinc-950/60",
                          )
                          .children(
                            h.p
                              .class("text-[11px] text-zinc-500 dark:text-zinc-400")
                              .children("Conversions"),
                            h.p
                              .class(
                                "mt-0.5 font-mono text-[13px] font-medium text-zinc-950 dark:text-zinc-50 tabular-nums",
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

    // Tab 2: Change Sheet Queue
    options.activeTab === "queue" &&
      options.proposals.length === 0 &&
      PealEmptyState(h, {
        description: "Proposed ad changes appear here for approval.",
        title: "No pending changes",
      }),
    options.activeTab === "queue" &&
      options.proposals.length > 0 &&
      h.div.class("space-y-3").children(
        options.proposals.map((proposal) => {
          const account = options.accounts.find((a) => a.id === proposal.adAccountId);
          const accountReadOnly = account !== undefined && account.status !== "writesApproved";
          const projectedDailyCents =
            (account?.dailyBudgetCapCents ?? 25_000) > 0
              ? Math.max(0, proposal.estimatedDailySpendDeltaCents)
              : 0;
          const breachesCap =
            account !== undefined &&
            exceedsSpendCeiling(
              {
                currency: "USD",
                dailyBudgetCapCents: account.dailyBudgetCapCents,
                monthlySpendCeilingCents: account.monthlySpendCeilingCents,
              },
              projectedDailyCents,
              account.currentMonthSpendCents,
              15,
            );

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
                    .class("font-mono text-zinc-500 dark:text-zinc-400")
                    .children(
                      `${proposal.field}: ${proposal.currentValue} → ${proposal.proposedValue}`,
                    ),
                ),
                h.p
                  .class("text-[13px] leading-relaxed text-zinc-700 dark:text-zinc-300")
                  .children(proposal.rationale),
                account !== undefined &&
                  PealMeter(h, {
                    key: `cap-${proposal.id}`,
                    label: `Monthly spend ceiling (${account.name})`,
                    max: account.monthlySpendCeilingCents,
                    value: account.currentMonthSpendCents,
                    valueText: `${formatUsdCents(account.currentMonthSpendCents)} / ${formatUsdCents(account.monthlySpendCeilingCents)}`,
                  }),
                accountReadOnly &&
                  proposal.status === "pendingApproval" &&
                  PealCallout(h, {
                    body: "Enable writes under Accounts before approving.",
                    title: "Account is read-only",
                    tone: "warning",
                  }),
                proposal.verificationNote !== null &&
                  h.p
                    .class("text-xs text-emerald-700 dark:text-emerald-400")
                    .children(`✓ ${proposal.verificationNote}`),
                h.div
                  .class(
                    "flex flex-wrap items-center justify-end gap-2 border-t border-zinc-100 pt-3 dark:border-zinc-800/80",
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
                        disabled: accountReadOnly || breachesCap,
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
      h.div.class("grid grid-cols-1 gap-4 md:grid-cols-2").children(
        options.accounts.map((account) => {
          const writesEnabled = account.status === "writesApproved";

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
                  max: account.monthlySpendCeilingCents,
                  value: account.currentMonthSpendCents,
                  valueText: `${formatUsdCents(account.currentMonthSpendCents)} / ${formatUsdCents(account.monthlySpendCeilingCents)}`,
                }),
                h.p
                  .class("text-xs text-zinc-500 dark:text-zinc-400")
                  .children(
                    `Daily cap: ${formatUsdCents(account.dailyBudgetCapCents)}/day · ${account.currency}`,
                  ),
                PealSwitch(h, {
                  checked: writesEnabled,
                  description:
                    "Owners can approve Change Sheets within caps. Agents stay propose-only.",
                  label: "Allow approved writes",
                  name: `writes-${account.id}`,
                  onToggle: (checked) => options.onToggleAccountWrites(account.id, checked),
                }),
              ),
            ],
            description: account.id,
            key: account.id,
            title: account.name,
          });
        }),
      ),
  );
};
