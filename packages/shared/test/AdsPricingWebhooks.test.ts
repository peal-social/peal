import { describe, expect, it } from "bun:test";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { AdSpendCeiling } from "../src/Ads.ts";
import { AdChangeProposalSummary, AdPerformanceRow, exceedsSpendCeiling } from "../src/Ads.ts";
import {
  AdAccountId,
  AdCampaignId,
  AdChangeProposalId,
  MediaAssetId,
  WorkspaceId,
} from "../src/Ids.ts";
import type { PlanTier, XBillingMode } from "../src/Pricing.ts";
import {
  accountLimitReason,
  computeXPostUsageChargeCents,
  effectiveMonthlyXUsage,
  entitlementsFor,
  hasUsageMonthAdvanced,
  isXLinkPostBlocked,
  isXPostingUnavailableOnPlan,
  monthlyPlanUsdCents,
  planRateCard,
  planSubscriptionQuantity,
  socialAccountLimit,
  utcYearMonth,
  xApiCostCents,
} from "../src/Pricing.ts";
import { roleHasCapability } from "../src/Roles.ts";
import { deliveryOf, Subscribable, SubscribableEventType } from "../src/WebhookEvents.ts";

describe("Ads safety guardrails and schemas", () => {
  const ceiling: AdSpendCeiling = {
    currency: "USD",
    dailyBudgetCapCents: 10_000,
    monthlySpendCeilingCents: 400_000,
  };

  it("blocks daily budgets exceeding the daily cap or projected monthly ceiling", () => {
    expect(
      exceedsSpendCeiling(ceiling, {
        currentMonthSpendCents: 300_000,
        proposedDailyBudgetCents: 10_000,
        remainingDaysInMonth: 10,
      }),
    ).toBe(false);
    expect(
      exceedsSpendCeiling(ceiling, {
        currentMonthSpendCents: 0,
        proposedDailyBudgetCents: 10_001,
        remainingDaysInMonth: 1,
      }),
    ).toBe(true);
    expect(
      exceedsSpendCeiling(ceiling, {
        currentMonthSpendCents: 300_001,
        proposedDailyBudgetCents: 10_000,
        remainingDaysInMonth: 10,
      }),
    ).toBe(true);
    expect(
      exceedsSpendCeiling(ceiling, {
        currentMonthSpendCents: 0,
        proposedDailyBudgetCents: -100,
        remainingDaysInMonth: 10,
      }),
    ).toBe(true);
    // Cumulative committed daily budget cannot bypass monthly ceiling
    expect(
      exceedsSpendCeiling(ceiling, {
        committedDailyBudgetCents: 5_000,
        currentMonthSpendCents: 300_000,
        proposedDailyBudgetCents: 6_000,
        remainingDaysInMonth: 10,
      }),
    ).toBe(true);
    expect(
      exceedsSpendCeiling(ceiling, {
        committedDailyBudgetCents: 5_000,
        currentMonthSpendCents: 300_000,
        proposedDailyBudgetCents: 5_000,
        remainingDaysInMonth: 10,
      }),
    ).toBe(false);
  });

  it("blocks daily budgets that pass the ceiling over a whole month, however few days are left", () => {
    expect(
      exceedsSpendCeiling(ceiling, {
        committedDailyBudgetCents: 6_903,
        currentMonthSpendCents: 0,
        proposedDailyBudgetCents: 6_000,
        remainingDaysInMonth: 1,
      }),
    ).toBe(false);
    expect(
      exceedsSpendCeiling(ceiling, {
        committedDailyBudgetCents: 6_904,
        currentMonthSpendCents: 0,
        proposedDailyBudgetCents: 6_000,
        remainingDaysInMonth: 1,
      }),
    ).toBe(true);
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

  it("decodes structured Change Sheet proposals and attribution-tagged performance rows", () => {
    const maybeProposal = Schema.decodeOption(AdChangeProposalSummary)({
      adAccountId: AdAccountId.make("adacct_meta_1"),
      campaignId: AdCampaignId.make("camp_1"),
      currentValue: "$50.00/day",
      estimatedDailySpendDeltaCents: 2500,
      field: "dailyBudgetCents",
      id: AdChangeProposalId.make("prop_1"),
      kind: "updateBudget",
      linkedPostId: null,
      network: "meta",
      proposedByKind: "agent",
      proposedValue: "$75.00/day",
      rationale: "ROAS stayed above 3.4x for 7 consecutive days.",
      status: "pendingApproval",
      targetRef: "campaign:camp_1",
    });

    expect(Option.isSome(maybeProposal)).toBe(true);

    const maybeMetrics = Schema.decodeOption(AdPerformanceRow)({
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

    expect(Option.isSome(maybeMetrics)).toBe(true);
  });
});

describe("Flat USD pricing and role permissions", () => {
  it("enforces $0 / $29 / $49 / $99 flat USD tiers and unlimited self-hosted mode", () => {
    expect(planRateCard.free.monthlyPriceUsdCents).toBe(0);
    expect(planRateCard.free.maxSocialAccounts).toBe(3);

    expect(planRateCard.pro.monthlyPriceUsdCents).toBe(2900);
    expect(planRateCard.pro.maxSocialAccounts).toBe(10);

    expect(planRateCard.agency.monthlyPriceUsdCents).toBe(4900);
    expect(planRateCard.agency.maxSocialAccounts).toBe(30);
    expect(Object.values(planRateCard).every((plan) => plan.unlimitedWeeklyReviewLinks)).toBe(true);

    expect(planRateCard.scale.monthlyPriceUsdCents).toBe(9900);
    expect(planRateCard.scale.includedSocialAccounts).toBe(100);
    expect(planRateCard.scale.maxSocialAccounts).toBeNull();

    const selfHosted = entitlementsFor("free", false);

    expect(selfHosted.tier).toBe("selfHosted");
    expect(selfHosted.maxSocialAccounts).toBeNull();
    expect(xApiCostCents.linkPost).toBe(20);
  });

  it("sells plans that differ only by price, accounts and X posts", () => {
    const differences = Object.keys(planRateCard.free).filter(
      (key) =>
        new Set(Object.values(planRateCard).map((plan) => JSON.stringify({ ...plan }[key]))).size >
        1,
    );

    expect(differences.toSorted()).toEqual([
      "extraSocialAccountUsdCents",
      "includedMonthlyStandardXPosts",
      "includedSocialAccounts",
      "maxSocialAccounts",
      "monthlyPriceUsdCents",
      "tier",
    ]);
  });

  it("charges $1 for each Scale account past 100 and nothing extra on other plans", () => {
    expect([0, 100, 101, 150, 500].map((count) => monthlyPlanUsdCents("scale", count))).toEqual([
      9900, 9900, 10_000, 14_900, 49_900,
    ]);
    expect(monthlyPlanUsdCents("agency", 500)).toBe(4900);
    expect(monthlyPlanUsdCents("selfHosted", 500)).toBe(0);

    // Stripe multiplies a flat price by the quantity, so only Scale may go above 1.
    expect([0, 100, 101].map((count) => planSubscriptionQuantity("scale", count))).toEqual([
      1, 1, 101,
    ]);
    expect(planSubscriptionQuantity("pro", 500)).toBe(1);
  });

  it("takes the accounts away from a second Free workspace, and from nothing else", () => {
    const limit = (tier: PlanTier, freeAllowanceTaken?: boolean, billingEnabled = true) =>
      socialAccountLimit({ billingEnabled, freeAllowanceTaken, tier });

    expect(limit("free")).toBe(3);
    expect(limit("free", false)).toBe(3);
    expect(limit("free", true)).toBe(0);
    expect(limit("pro", true)).toBe(10);
    expect(limit("scale", true)).toBeNull();
    expect(limit("free", true, false)).toBeNull();

    expect(accountLimitReason(0)).toContain("already have a Free workspace");
    expect(accountLimitReason(10)).toContain("Plan limit reached (10 connected social accounts)");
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
  it("keeps SubscribableEventType aligned 1-to-1 with Subscribable event definitions", () => {
    const typesFromSchemas = Subscribable.map((schema) => schema.fields.type.literal);

    expect(typesFromSchemas).toEqual([...SubscribableEventType.literals]);
  });

  it("validates signed delivery envelopes for ad change proposals", () => {
    const adProposedSchema = Subscribable.find(
      (
        entry,
      ): entry is Extract<
        (typeof Subscribable)[number],
        { readonly fields: { readonly type: Schema.Literal<"ad_change.proposed"> } }
      > => entry.fields.type.literal === "ad_change.proposed",
    );

    expect(adProposedSchema).toBeDefined();

    if (adProposedSchema !== undefined) {
      const envelope = deliveryOf(adProposedSchema);
      const maybeEvent = Schema.decodeOption(envelope)({
        data: {
          adAccountId: AdAccountId.make("adacct_1"),
          kind: "pauseCampaign",
          network: "meta",
          proposalId: AdChangeProposalId.make("prop_9"),
          workspaceId: WorkspaceId.make("ws_1"),
        },
        event_id: "evt_01",
        timestamp: 1_797_336_000,
        type: "ad_change.proposed",
      });

      expect(Option.isSome(maybeEvent)).toBe(true);
    }
  });

  it("evaluates X link-post blocking, UTC month rollover, and multi-part X usage charges accurately", () => {
    expect(
      isXLinkPostBlocked({
        billingEnabled: true,
        tier: "pro",
        xBillingMode: "includedAllowance",
      }),
    ).toBe(true);
    expect(
      isXLinkPostBlocked({
        billingEnabled: true,
        tier: "pro",
        xBillingMode: "atCostCapped",
      }),
    ).toBe(true);
    expect(
      isXLinkPostBlocked({
        billingEnabled: true,
        tier: "pro",
        xBillingMode: "byoApp",
      }),
    ).toBe(false);
    expect(
      isXLinkPostBlocked({
        billingEnabled: true,
        tier: "selfHosted",
        xBillingMode: "includedAllowance",
      }),
    ).toBe(false);
    expect(
      isXLinkPostBlocked({
        billingEnabled: false,
        tier: "pro",
        xBillingMode: "includedAllowance",
      }),
    ).toBe(false);

    expect(utcYearMonth(Date.UTC(2026, 11, 20))).toBe("2026-12");
    expect(hasUsageMonthAdvanced(undefined, "2026-12")).toBe(true);
    expect(hasUsageMonthAdvanced("", "2026-12")).toBe(true);
    expect(hasUsageMonthAdvanced(undefined, "")).toBe(false);
    expect(hasUsageMonthAdvanced("2026-12", "2026-12")).toBe(false);
    expect(hasUsageMonthAdvanced("2027-01", "2026-12")).toBe(false);
    expect(hasUsageMonthAdvanced("2026-11", "2026-12")).toBe(true);

    const legacyRolled = effectiveMonthlyXUsage(
      { usageMonth: undefined, xMonthSpendCents: 6, xStandardPostsUsed: 30 },
      Date.UTC(2026, 11, 28),
    );
    expect(legacyRolled).toEqual({
      currentMonth: "2026-12",
      rolledOver: true,
      xMonthSpendCents: 0,
      xStandardPostsUsed: 0,
    });

    const sameMonth = effectiveMonthlyXUsage(
      { usageMonth: "2026-12", xMonthSpendCents: 6, xStandardPostsUsed: 25 },
      Date.UTC(2026, 11, 28),
    );
    expect(sameMonth).toEqual({
      currentMonth: "2026-12",
      rolledOver: false,
      xMonthSpendCents: 6,
      xStandardPostsUsed: 25,
    });

    const rolledMonth = effectiveMonthlyXUsage(
      { usageMonth: "2026-12", xMonthSpendCents: 6, xStandardPostsUsed: 25 },
      Date.UTC(2027, 0, 1),
    );
    expect(rolledMonth).toEqual({
      currentMonth: "2027-01",
      rolledOver: true,
      xMonthSpendCents: 0,
      xStandardPostsUsed: 0,
    });

    expect(
      computeXPostUsageChargeCents({
        billingEnabled: false,
        postCount: 50,
        standardPostsUsed: 100,
        tier: "free",
        xBillingMode: "includedAllowance",
      }),
    ).toBe(0);
    expect(
      computeXPostUsageChargeCents({
        billingEnabled: true,
        postCount: 50,
        standardPostsUsed: 100,
        tier: "selfHosted",
        xBillingMode: "includedAllowance",
      }),
    ).toBe(0);
    expect(
      computeXPostUsageChargeCents({
        billingEnabled: true,
        postCount: 50,
        standardPostsUsed: 100,
        tier: "free",
        xBillingMode: "byoApp",
      }),
    ).toBe(0);
    expect(
      computeXPostUsageChargeCents({
        billingEnabled: true,
        postCount: 2,
        standardPostsUsed: 198,
        tier: "pro",
        xBillingMode: "includedAllowance",
      }),
    ).toBe(0);
    // Free includes no X posts, so the first one is already over.
    expect(
      computeXPostUsageChargeCents({
        billingEnabled: true,
        postCount: 1,
        standardPostsUsed: 0,
        tier: "free",
        xBillingMode: "includedAllowance",
      }),
    ).toBe(2);
    expect(
      computeXPostUsageChargeCents({
        billingEnabled: true,
        postCount: 4,
        standardPostsUsed: 198,
        tier: "pro",
        xBillingMode: "atCostCapped",
      }),
    ).toBe(4);
    expect(
      computeXPostUsageChargeCents({
        billingEnabled: true,
        postCount: 3,
        standardPostsUsed: 200,
        tier: "pro",
        xBillingMode: "atCostCapped",
      }),
    ).toBe(6);
  });

  it("blocks X posting only on a Cloud plan with no X posts and no own X app", () => {
    const blocked = (
      tier: PlanTier,
      xBillingMode: XBillingMode = "includedAllowance",
      billingEnabled = true,
    ) => isXPostingUnavailableOnPlan({ billingEnabled, tier, xBillingMode });

    expect(planRateCard.free.includedMonthlyStandardXPosts).toBe(0);
    expect(blocked("free")).toBe(true);
    // A downgraded workspace can keep a stale `atCostCapped`; it still can't pay for overage.
    expect(blocked("free", "atCostCapped")).toBe(true);
    expect(blocked("free", "byoApp")).toBe(false);
    expect(blocked("free", "includedAllowance", false)).toBe(false);
    expect(blocked("selfHosted")).toBe(false);
    for (const tier of ["pro", "agency", "scale"] as const) {
      expect(blocked(tier)).toBe(false);
    }
  });
});
