/**
 * TLA-ts formal verification model of FIXED `packages/shared/src/Ads.ts` (`exceedsSpendCeiling`):
 * Fails closed whenever `remainingDaysInMonth < 1` or `currentMonthSpendCents < 0` or negative caps,
 * and holds the ceiling for a whole month too, because daily budgets keep running after this one.
 */

let dailyBudgetCapCents = 200;
let monthlySpendCeilingCents = 3100;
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
  if (proposedDaily * 31 > monthlySpendCeilingCents) return true;
  return monthSpend + proposedDaily * remDays > monthlySpendCeilingCents;
};

export const checkZeroRemainingDays = () => {
  const blocked = exceedsSpendCeilingImpl(100, 3050, 0);
  if (!blocked && 3050 + 100 > monthlySpendCeilingCents) {
    bypassedMonthlyCeiling = true;
  }
};

export const checkNegativeMonthSpend = () => {
  const blocked = exceedsSpendCeilingImpl(100, -100, 6);
  if (!blocked) {
    bypassedMonthlyCeiling = true;
  }
};

export const checkValidOverCap = () => {
  const blocked = exceedsSpendCeilingImpl(100, 3050, 1);
  if (!blocked) {
    bypassedMonthlyCeiling = true;
  }
};

export const checkBudgetRunsOnNextMonth = () => {
  const blocked = exceedsSpendCeilingImpl(110, 0, 1);
  if (!blocked && 110 * 31 > monthlySpendCeilingCents) {
    bypassedMonthlyCeiling = true;
  }
};

export const monthlyCeilingNeverBypassedByInvalidInputs = () => !bypassedMonthlyCeiling;
