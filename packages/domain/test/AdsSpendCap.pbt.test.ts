import { describe, expect, it } from "bun:test";
import { checkProperty, gen } from "@anomaly/tear/pbt";
import { exceedsSpendCeiling } from "@peal/shared/Ads";

describe("Ads spend-ceiling property-based invariants (@anomaly/tear)", () => {
  it("never admits any daily budget that breaches daily cap or projected monthly ceiling", () => {
    checkProperty(
      gen.record({
        currentMonthSpendCents: gen.int({ max: 500_000, min: 0 }),
        dailyBudgetCapCents: gen.int({ max: 50_000, min: 0 }),
        monthlySpendCeilingCents: gen.int({ max: 1_000_000, min: 0 }),
        proposedDailyBudgetCents: gen.int({ max: 100_000, min: -100 }),
        remainingDaysInMonth: gen.int({ max: 31, min: 0 }),
      }),
      ({
        currentMonthSpendCents,
        dailyBudgetCapCents,
        monthlySpendCeilingCents,
        proposedDailyBudgetCents,
        remainingDaysInMonth,
      }) => {
        const blocked = exceedsSpendCeiling(
          { currency: "USD", dailyBudgetCapCents, monthlySpendCeilingCents },
          proposedDailyBudgetCents,
          currentMonthSpendCents,
          remainingDaysInMonth,
        );

        const projected = currentMonthSpendCents + proposedDailyBudgetCents * remainingDaysInMonth;

        if (!blocked) {
          expect(proposedDailyBudgetCents).toBeGreaterThanOrEqual(0);
          expect(proposedDailyBudgetCents).toBeLessThanOrEqual(dailyBudgetCapCents);
          expect(projected).toBeLessThanOrEqual(monthlySpendCeilingCents);
          // The budget keeps running after this month.
          expect(proposedDailyBudgetCents * 31).toBeLessThanOrEqual(monthlySpendCeilingCents);
        }
      },
    );
  });
});
