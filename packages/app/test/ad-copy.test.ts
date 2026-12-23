import { assert, describe, it } from "@effect/vitest";
import {
  formatAdToken,
  formatAdValue,
  formatAttributionWindow,
} from "../src/features/ads/AdCopy.ts";

describe("ad proposal and campaign copy", () => {
  it("reads API field names as plain words", () => {
    assert.strictEqual(formatAdToken("dailyBudget"), "Daily budget");
    assert.strictEqual(formatAdToken("boostDailyBudgetUsd"), "Boost daily budget");
    assert.strictEqual(formatAdToken("demo_booked"), "Demo booked");
    assert.strictEqual(formatAdToken(""), "");
  });

  it("lists JSON keywords and never rewrites any other value an owner approves", () => {
    assert.strictEqual(formatAdValue('["toy robot", "diy kit"]'), '"toy robot", "diy kit"');
    assert.strictEqual(formatAdValue("$160/day"), "$160/day");
    assert.strictEqual(formatAdValue("[1, 2]"), "[1, 2]");
    assert.strictEqual(formatAdValue("[broken"), "[broken");
  });

  it("spells out attribution windows it fully understands and keeps the rest as sent", () => {
    assert.strictEqual(formatAttributionWindow("30d_click"), "30-day click");
    assert.strictEqual(formatAttributionWindow("1d_view_7d_click"), "1-day view, 7-day click");
    assert.strictEqual(formatAttributionWindow("7d_click_v2"), "7d_click_v2");
    assert.strictEqual(formatAttributionWindow("data_driven"), "data_driven");
  });
});
