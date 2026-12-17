import { describe, expect, it } from "bun:test";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { AdSpendCeiling } from "../src/Ads.ts";
import { AdPerformanceRow, exceedsSpendCeiling } from "../src/Ads.ts";
import { AdAccountId, AdCampaignId, MediaAssetId, WorkspaceId } from "../src/Ids.ts";
import { entitlementsFor, planRateCard, xApiCostCents } from "../src/Pricing.ts";
import { roleHasCapability } from "../src/Roles.ts";
import { SubscribableEventType } from "../src/WebhookEvents.ts";

describe("Ads safety guardrails and schemas", () => {
  const ceiling: AdSpendCeiling = {
    currency: "USD",
    dailyBudgetCapCents: 10_000,
    monthlySpendCeilingCents: 200_000,
  };

  it("blocks daily budgets exceeding the daily cap or projected monthly ceiling", () => {
    expect(exceedsSpendCeiling(ceiling, 10_000, 100_000, 10)).toBe(false);
    expect(exceedsSpendCeiling(ceiling, 10_001, 0, 1)).toBe(true);
    expect(exceedsSpendCeiling(ceiling, 10_000, 100_001, 10)).toBe(true);
    expect(exceedsSpendCeiling(ceiling, -100, 0, 10)).toBe(true);
    // Cumulative committed daily budget cannot bypass monthly ceiling
    expect(exceedsSpendCeiling(ceiling, 6_000, 100_000, 10, 5_000)).toBe(true);
    expect(exceedsSpendCeiling(ceiling, 5_000, 100_000, 10, 5_000)).toBe(false);
  });

  it("rejects path traversal and delimiter injection in branded IDs", () => {
    for (const unsafe of [
      "../../../ws_victim/media/x",
      "ws_1/sub",
      "ws_1:admin",
      "ws..1",
      "ws 1",
      "-leading-dash",
      "ws_1\\evil",
    ]) {
      expect(Option.isNone(Schema.decodeOption(WorkspaceId)(unsafe))).toBe(true);
      expect(Option.isNone(Schema.decodeOption(MediaAssetId)(unsafe))).toBe(true);
    }

    expect(Option.isSome(Schema.decodeOption(WorkspaceId)("ws_valid-01"))).toBe(true);
    expect(Option.isSome(Schema.decodeOption(MediaAssetId)("med_abc-123"))).toBe(true);
  });

  it("decodes attribution-tagged ad performance rows", () => {
    const metrics = Schema.decodeOption(AdPerformanceRow)({
      adAccountId: AdAccountId.make("adacct_google_1"),
      attributionWindow: "30d_click",
      campaignId: AdCampaignId.make("camp_g_1"),
      clicks: 412,
      conversionAction: "signup_completed",
      conversions: 28,
      currency: "USD",
      impressions: 9800,
      linkedPostId: null,
      network: "google",
      spendCents: 42_500,
    });

    expect(Option.isSome(metrics)).toBe(true);
  });
});

describe("Flat USD pricing and role permissions", () => {
  it("enforces $0 / $29 / $49 / $99 flat USD tiers and unlimited self-hosted mode", () => {
    expect(planRateCard.free.monthlyPriceUsdCents).toBe(0);
    expect(planRateCard.free.maxSocialAccounts).toBe(3);
    expect(planRateCard.free.adsWriteApprovalEnabled).toBe(false);

    expect(planRateCard.pro.monthlyPriceUsdCents).toBe(2900);
    expect(planRateCard.pro.maxSocialAccounts).toBe(10);
    expect(planRateCard.pro.adsWriteApprovalEnabled).toBe(true);

    expect(planRateCard.agency.monthlyPriceUsdCents).toBe(4900);
    expect(planRateCard.agency.maxSocialAccounts).toBe(30);
    expect(planRateCard.agency.unlimitedWeeklyReviewLinks).toBe(true);
    expect(planRateCard.agency.clientConnectLinksIncluded).toBe(true);

    expect(planRateCard.scale.monthlyPriceUsdCents).toBe(9900);
    expect(planRateCard.scale.maxSocialAccounts).toBe(100);

    const selfHosted = entitlementsFor("free", false);

    expect(selfHosted.tier).toBe("selfHosted");
    expect(selfHosted.maxSocialAccounts).toBeNull();
    expect(selfHosted.adsWriteApprovalEnabled).toBe(true);
    expect(xApiCostCents.linkPost).toBe(20);
  });

  it("restricts ad spend approvals and spend-cap changes exclusively to workspace owners", () => {
    expect(roleHasCapability("owner", "ads:approve")).toBe(true);
    expect(roleHasCapability("owner", "ads:configureCaps")).toBe(true);
    expect(roleHasCapability("editor", "ads:propose")).toBe(true);
    expect(roleHasCapability("editor", "ads:approve")).toBe(false);
    expect(roleHasCapability("approver", "posts:review")).toBe(true);
    expect(roleHasCapability("approver", "ads:approve")).toBe(false);
  });
});

describe("Standard Webhooks catalogue", () => {
  it("exposes all 14 subscribable event types", () => {
    expect(SubscribableEventType.literals).toHaveLength(14);
    expect(Option.isSome(Schema.decodeOption(SubscribableEventType)("ad_change.proposed"))).toBe(
      true,
    );
    expect(Option.isNone(Schema.decodeUnknownOption(SubscribableEventType)("unknown.event"))).toBe(
      true,
    );
  });
});
