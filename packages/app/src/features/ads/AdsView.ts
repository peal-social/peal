import { exceedsSpendCeiling } from "@peal/shared/Ads";
import {
  adNetworkMeta,
  formatUsdCents,
  PealBadge,
  PealButton,
  PealCallout,
  PealCard,
  PealEmptyState,
  PealMeter,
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

export interface AdsViewOptions<M> {
  readonly accounts: readonly SampleAdAccount[];
  readonly activeTab: AdsTab;
  readonly boostPost: SamplePost | null;
  readonly campaigns: readonly SampleAdCampaign[];
  readonly onApproveProposal: (proposalId: string) => M;
  readonly onCreateBoostProposal: (postId: string) => M;
  readonly onDismissBoostPrompt: M;
  readonly onRejectProposal: (proposalId: string) => M;
  readonly onRollbackProposal: (proposalId: string) => M;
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
  pendingApproval: "Pending owner approval",
  rejected: "Rejected",
  rolledBack: "Rolled back",
  verified: "Live verified",
};

/**
 * 3-tab Ads Control Plane (`Overview`, `Change Sheet Queue`, `Ad Accounts`):
 * read-only by default, explicit attribution windows, human-owner Change Sheet approvals,
 * hard USD spend caps, live post-write verification, and 1-click rollback.
 */
export const AdsView = <M>(h: Html.H<M>, options: AdsViewOptions<M>) => {
  const pendingCount = options.proposals.filter((p) => p.status === "pendingApproval").length;

  return h.div.class("space-y-4").children(
    PealCallout(h, {
      body: "Paid Meta Ads and Google Ads campaigns are tracked with explicit attribution windows and conversion actions, and are never blended with organic social reach.",
      title: "Safety-first Ads control plane (read-only by default)",
      tone: "lavender",
    }),
    options.boostPost !== null &&
      PealCallout(h, {
        action: [
          PealButton(h, {
            children: ["Propose $50/day Meta Boost"],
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
        body: `Create a Change Sheet proposal to boost "${options.boostPost.title}" for 5 days at $50/day ($250 total) within Northstar Meta Ads spend caps. No spend executes until an owner approves.`,
        title: "1-click organic post boost (Change Sheet)",
        tone: "info",
      }),
    PealTabs(h, {
      active: options.activeTab,
      ariaLabel: "Ads control plane sections",
      items: [
        { badge: String(options.campaigns.length), id: "overview", label: "Overview" },
        {
          ...(pendingCount > 0 ? { badge: String(pendingCount) } : {}),
          id: "queue",
          label: "Change Sheet Queue",
        },
        { badge: String(options.accounts.length), id: "accounts", label: "Ad Accounts" },
      ],
      onSelect: options.onSelectTab,
    }),

    // Tab 1: Overview
    options.activeTab === "overview" &&
      options.campaigns.length === 0 &&
      PealEmptyState(h, {
        description:
          "Connect a Meta Ads or Google Ads account in read-only mode to inspect spend, conversions, and attribution windows side by side.",
        title: "No paid campaigns synced yet",
      }),
    options.activeTab === "overview" &&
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
                  .class("grid grid-cols-2 gap-3 sm:grid-cols-4")
                  .children(
                    h.div
                      .class("rounded-lg border border-neutral-100 bg-neutral-50 p-2.5")
                      .children(
                        h.p.class("text-[11px] text-neutral-500").children("Spend (USD)"),
                        h.p
                          .class("mt-0.5 font-mono text-sm font-semibold text-neutral-950")
                          .children(formatUsdCents(campaign.spendCents)),
                      ),
                    h.div
                      .class("rounded-lg border border-neutral-100 bg-neutral-50 p-2.5")
                      .children(
                        h.p.class("text-[11px] text-neutral-500").children("Daily budget"),
                        h.p
                          .class("mt-0.5 font-mono text-sm font-semibold text-neutral-950")
                          .children(formatUsdCents(campaign.dailyBudgetCents)),
                      ),
                    h.div
                      .class("rounded-lg border border-neutral-100 bg-neutral-50 p-2.5")
                      .children(
                        h.p.class("text-[11px] text-neutral-500").children("Clicks"),
                        h.p
                          .class("mt-0.5 font-mono text-sm font-semibold text-neutral-950")
                          .children(String(campaign.clicks)),
                      ),
                    h.div
                      .class("rounded-lg border border-neutral-100 bg-neutral-50 p-2.5")
                      .children(
                        h.p.class("text-[11px] text-neutral-500").children("Conversions"),
                        h.p
                          .class("mt-0.5 font-mono text-sm font-semibold text-neutral-950")
                          .children(String(campaign.conversions)),
                      ),
                  ),
                h.div.class("flex flex-wrap items-center gap-2 text-xs").children(
                  PealBadge(h, {
                    label: `Attribution: ${campaign.attributionWindow}`,
                    tone: "blue",
                  }),
                  PealBadge(h, {
                    label: `Action: ${campaign.conversionAction}`,
                    tone: "neutral",
                  }),
                  campaign.linkedPostId !== null &&
                    PealBadge(h, {
                      label: `Linked organic post: ${campaign.linkedPostId}`,
                      tone: "lavender",
                    }),
                ),
              ),
            ],
            description: `${String(campaign.impressions)} paid impressions · kept separate from organic`,
            key: campaign.id,
            title: campaign.name,
          }),
        ),
      ),

    // Tab 2: Change Sheet Queue
    options.activeTab === "queue" &&
      options.proposals.length === 0 &&
      PealEmptyState(h, {
        description:
          "When an AI agent (`ads:propose`) or editor proposes a budget update, pause, boost, or negative keyword, it appears here for 1-click human owner review.",
        title: "Change Sheet queue is clear",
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
                    .class("font-mono text-neutral-600")
                    .children(
                      `${proposal.field}: ${proposal.currentValue} → ${proposal.proposedValue}`,
                    ),
                ),
                h.p.class("text-sm leading-relaxed text-neutral-800").children(proposal.rationale),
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
                    body: "This ad account is currently in Read-Only mode. Enable human-approved writes under the Ad Accounts tab before approving.",
                    title: "Account is read-only",
                    tone: "warning",
                  }),
                proposal.verificationNote !== null &&
                  h.p.class("text-xs text-emerald-700").children(`✓ ${proposal.verificationNote}`),
                h.div
                  .class(
                    "flex flex-wrap items-center justify-end gap-2 border-t border-neutral-100 pt-3",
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
                        children: ["Approve & verify live"],
                        disabled: accountReadOnly || breachesCap,
                        focusableWhenDisabled: true,
                        onPress: options.onApproveProposal(proposal.id),
                        size: "sm",
                        variant: "primary",
                      }),
                    proposal.status === "verified" &&
                      PealButton(h, {
                        children: ["1-click Rollback"],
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
                label: writesEnabled ? "Human-approved writes" : "Read-only",
                tone: writesEnabled ? "blue" : "neutral",
              }),
            ],
            children: [
              h.div.class("space-y-4").children(
                PealMeter(h, {
                  key: `acct-month-${account.id}`,
                  label: "Current month spend vs. hard USD ceiling",
                  max: account.monthlySpendCeilingCents,
                  value: account.currentMonthSpendCents,
                  valueText: `${formatUsdCents(account.currentMonthSpendCents)} / ${formatUsdCents(account.monthlySpendCeilingCents)}`,
                }),
                h.p
                  .class("text-xs text-neutral-600")
                  .children(
                    `Hard daily budget cap: ${formatUsdCents(account.dailyBudgetCapCents)}/day · Currency: ${account.currency}`,
                  ),
                PealSwitch(h, {
                  checked: writesEnabled,
                  description:
                    "Off = strict read-only. On = human owners can approve Change Sheet proposals within caps; AI agents remain propose-only.",
                  label: "Allow human-owner-approved Change Sheets",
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
