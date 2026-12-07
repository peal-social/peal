import { assert, describe, it } from "@effect/vitest";
import { initialCustomer } from "../src/Customer/CustomerState.ts";
import { initialPeriod, withCount } from "../src/Period/PeriodState.ts";
import { capCrossings } from "../src/Period/Thresholds.ts";
import { card } from "./fixtures.ts";

const xCharged = (charge: number) =>
  withCount(initialPeriod, "xApi", { used: 0, billed: 0, charge, reports: 0, forgiven: 0 });
const xCap = (cap: number) => ({ ...initialCustomer, spendCaps: { assistant: null, x: cap } });

describe("the spend cap shares a claim crosses", () => {
  it("a cap of zero is never told, from no charge to any", () => {
    assert.isUndefined(capCrossings(card, "xApi", "payAsYouGo", xCap(0), xCharged(0), 0));
    assert.isUndefined(capCrossings(card, "xApi", "payAsYouGo", xCap(0), xCharged(0), 500));
  });

  it("a share the charge already stood on is not told again", () => {
    assert.deepStrictEqual(
      capCrossings(card, "xApi", "payAsYouGo", xCap(1_000), xCharged(800), 1_000),
      { group: "x", cap: 1_000, shares: [100] },
    );
  });
});
