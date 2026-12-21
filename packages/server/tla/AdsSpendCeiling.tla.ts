/**
 * TLA-ts formal verification model of FIXED `packages/shared/src/Ads.ts` (`exceedsSpendCeiling`):
 * Fails closed whenever `remainingDaysInMonth < 1` or `currentMonthSpendCents < 0` or negative caps.
 */

let dailyBudgetCapCents = 100;
let monthlySpendCeilingCents = 500;
let bypassedMonthlyCeiling = false;

const exceedsSpendCeilingImpl = (
  proposedDaily: number,
  monthSpend: number,
  remDays: number,
): boolean => {
  if (
    dailyBudgetCapCents < 0 ||
    monthlySpendCeilingCents < 0 ||
    proposedDaily < 0 ||
    monthSpend < 0 ||
    remDays < 1
  ) {
    return true;
  }
  if (proposedDaily > dailyBudgetCapCents) return true;
  return monthSpend + proposedDaily * remDays > monthlySpendCeilingCents;
};

export const checkZeroRemainingDays = () => {
  const blocked = exceedsSpendCeilingImpl(100, 450, 0);
  if (!blocked && 450 + 100 > monthlySpendCeilingCents) {
    bypassedMonthlyCeiling = true;
  }
};

export const checkNegativeMonthSpend = () => {
  const blocked = exceedsSpendCeilingImpl(100, -100, 6);
  if (!blocked && 100 * 6 > monthlySpendCeilingCents) {
    bypassedMonthlyCeiling = true;
  }
};

export const checkValidOverCap = () => {
  const blocked = exceedsSpendCeilingImpl(100, 450, 1);
  if (!blocked) {
    bypassedMonthlyCeiling = true;
  }
};

export const monthlyCeilingNeverBypassedByInvalidInputs = () => !bypassedMonthlyCeiling;
