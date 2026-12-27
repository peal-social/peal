import { assert, describe, it } from "@effect/vitest";
import { formatAdToken, formatAttributionWindow } from "../src/features/ads/AdCopy.ts";

describe("ad proposal and campaign copy", () => {
  it("reads API field names as plain words", () => {
    assert.strictEqual(formatAdToken("dailyBudget"), "Daily budget");
    assert.strictEqual(formatAdToken("boostDailyBudgetUsd"), "Boost daily budget");
    assert.strictEqual(formatAdToken("demo_booked"), "Demo booked");
    assert.strictEqual(formatAdToken(""), "");
  });

  it("spells out attribution windows it fully understands and keeps the rest as sent", () => {
    assert.strictEqual(formatAttributionWindow("30d_click"), "30-day click");
    assert.strictEqual(formatAttributionWindow("1d_view_7d_click"), "1-day view, 7-day click");
    assert.strictEqual(
      formatAttributionWindow("1d_engaged_view_7d_click"),
      "1-day engaged view, 7-day click",
    );
    assert.strictEqual(formatAttributionWindow("custom"), "Custom");
    assert.strictEqual(formatAttributionWindow("7d_click_v2"), "7d_click_v2");
    assert.strictEqual(formatAttributionWindow("data_driven"), "Data-driven");
  });
});
