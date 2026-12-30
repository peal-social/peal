import { exceedsDailyCap } from "@peal/domain";
import {
  DEFAULT_MAX_24H_BUDGET_DELTA_PCT,
  exceedsBudgetChangeLimit,
  passesMonthlyCeiling,
} from "@peal/shared/Ads";
import { formatMinorCurrency } from "@peal/ui/app";
import type { SampleAdAccount, SampleChangeProposal } from "../../state/WorkspaceData.ts";

interface ProposalNotice {
  readonly body: string;
  readonly title: string;
}

export const UNKNOWN_CURRENCY_FIX = "Reconnect this ad account so Peal can read its currency.";

export const setsNoBudget = (proposal: Pick<SampleChangeProposal, "kind">): boolean =>
  proposal.kind === "pauseCampaign" || proposal.kind === "addNegativeKeyword";

/**
 * Why an owner can't approve a proposal, or `null`. The card and the approval itself both ask here.
 * It only holds what the server refuses too, whatever else it knows. The rest is a warning.
 */
export const resolveProposalBlocker = (
  proposal: SampleChangeProposal,
  account: SampleAdAccount | undefined,
): ProposalNotice | null => {
  if (account === undefined) {
    return {
      body: "Connect the ad account and set its caps under Accounts, then approve.",
      title: "Ad account not connected",
    };
  }

  // The server lets an owner stop a campaign without a known currency or room under the caps.
  const needsAmounts = !setsNoBudget(proposal);
  if (needsAmounts && account.currency === null) {
    return {
      body: UNKNOWN_CURRENCY_FIX,
      title: "Currency unknown",
    };
  }

  if (account.status !== "writesApproved") {
    return {
      body: "Turn on Allow changes for this account, then approve.",
      title: "Account is read-only",
    };
  }

  if (!needsAmounts || account.currency === null) {
    return null;
  }

  if (exceedsDailyCap(proposal.proposedDailyBudgetCents, account)) {
    return {
      body: `${formatMinorCurrency(proposal.proposedDailyBudgetCents, account.currency)}/day is above this account's max daily budget of ${formatMinorCurrency(account.dailyBudgetCapCents, account.currency)}. This applies to a lower budget too. Raise the maximum, or propose a budget within it.`,
      title: "Exceeds spend ceiling",
    };
  }

  if (proposal.kind === "updateBudget" && (proposal.currentDailyBudgetCents ?? 0) <= 0) {
    return {
      body: "Peal hasn't read this campaign's daily budget from the ad network yet. Refresh the page in a minute. If this message is still here, reject the proposal and propose it again.",
      title: "Current budget not confirmed",
    };
  }

  return null;
};

/**
 * The app doesn't have the earlier changes of the last 24 hours, so it measures from the budget now.
 * The server may allow a change this one warns about.
 */
const budgetStepWarning = (
  proposal: SampleChangeProposal,
  account: SampleAdAccount,
): ProposalNotice | null => {
  const current = proposal.currentDailyBudgetCents ?? 0;
  const limitPct = account.max24hBudgetDeltaPct ?? DEFAULT_MAX_24H_BUDGET_DELTA_PCT;

  return proposal.kind === "updateBudget" &&
    exceedsBudgetChangeLimit({
      baselineMinorUnits: current,
      maxDeltaPct: limitPct,
      proposedMinorUnits: proposal.proposedDailyBudgetCents,
    })
    ? {
        body: `This is more than ${String(limitPct)}% away from the budget now, and this account allows ${String(limitPct)}% in 24 hours. Peal counts from the budget before any other change in that time, and checks it when you approve.`,
        title: "May change too much in 24 hours",
      }
    : null;
};

/** The app doesn't know what the account's other campaigns count for, so this can't say it fits. */
const monthlyCeilingWarning = (
  proposal: SampleChangeProposal,
  account: SampleAdAccount,
  remainingDays: number,
): ProposalNotice | null => {
  const raisesNothing =
    proposal.kind === "updateBudget" &&
    proposal.proposedDailyBudgetCents <= (proposal.currentDailyBudgetCents ?? 0);

  return !raisesNothing &&
    passesMonthlyCeiling({
      dailyBudgetCents: proposal.proposedDailyBudgetCents,
      monthlySpendCeilingCents: account.monthlySpendCeilingCents,
      remainingDays,
      spentCents: account.currentMonthSpendCents,
    })
    ? {
        body: "This budget looks too high for the monthly ceiling, even without your other campaigns. It has to fit a whole month. Peal checks it when you approve.",
        title: "May go past the monthly ceiling",
      }
    : null;
};

/** What the server may refuse a proposal for once an owner approves it. None of it blocks. */
export const resolveProposalWarnings = (
  proposal: SampleChangeProposal,
  account: SampleAdAccount | undefined,
  remainingDays: number,
): readonly ProposalNotice[] =>
  account === undefined || setsNoBudget(proposal)
    ? []
    : [
        budgetStepWarning(proposal, account),
        monthlyCeilingWarning(proposal, account, remainingDays),
      ].filter((warning) => warning !== null);
