import { describe, expect, it } from "bun:test";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { AdChangeKind } from "../src/Ads.ts";
import {
  computeAuthoritativeDailySpendDeltaCents,
  describeAdChange,
  EU_EEA_COUNTRIES,
  MetaBoostSpec,
  metaBoostTargetRef,
  normalizeGoogleCampaignTargetRef,
  parseMetaBoostTargetRef,
} from "../src/Ads.ts";

const isMetaBoostSpec = Schema.is(MetaBoostSpec);

const boost = {
  campaignName: "Launch post",
  durationDays: 7,
  endTimeIso: "2027-01-12T09:00:00.000Z",
  platform: "facebook" as const,
  platformAccountId: "111",
  platformPostId: "222",
  startTimeIso: "2027-01-05T09:00:00.000Z",
  targeting: { ageMax: 65, ageMin: 18, countries: ["US"] },
};

const targeting = (change: Readonly<Record<string, number | readonly string[]>>) => ({
  ...boost,
  targeting: { ...boost.targeting, ...change },
});

describe("MetaBoostSpec", () => {
  it("takes a boost whose post, schedule and audience hold together", () => {
    expect(isMetaBoostSpec(boost)).toBe(true);
    expect(isMetaBoostSpec({ ...boost, platformPostId: "111_222" })).toBe(true);
    expect(isMetaBoostSpec({ ...boost, platform: "instagram" })).toBe(true);
    expect(isMetaBoostSpec(targeting({ ageMax: 30, ageMin: 30 }))).toBe(true);
  });

  it.each([
    ["a post id that isn't one", { ...boost, platformPostId: "post_1" }],
    ["more days than its approver reads", { ...boost, endTimeIso: "2027-02-12T09:00:00.000Z" }],
    ["dates that aren't dates", { ...boost, endTimeIso: "later", startTimeIso: "soon" }],
    ["a minimum age above the maximum", targeting({ ageMax: 20, ageMin: 30 })],
    ["minors", targeting({ ageMin: 17 })],
    ["no country", targeting({ countries: [] })],
  ])("refuses %s", (_name, spec) => {
    expect(isMetaBoostSpec(spec)).toBe(false);
  });

  it("needs a beneficiary and a payer in the EU and EEA, and nowhere else", () => {
    const named = { dsaBeneficiary: "Northwind SAS", dsaPayor: "Northwind SAS" };
    const inNorway = targeting({ countries: ["US", "NO"] });

    expect(isMetaBoostSpec(inNorway)).toBe(false);
    expect(isMetaBoostSpec({ ...inNorway, dsaPayor: named.dsaPayor })).toBe(false);
    expect(isMetaBoostSpec({ ...inNorway, ...named })).toBe(true);
    expect(isMetaBoostSpec(targeting({ countries: ["GB", "CH"] }))).toBe(true);
    expect(EU_EEA_COUNTRIES.size).toBe(30);
  });
});

describe("a boost's targetRef", () => {
  it("names the same post when it is read back", () => {
    for (const post of [
      { platform: "facebook" as const, platformAccountId: "111", platformPostId: "111_222" },
      { platform: "instagram" as const, platformAccountId: "9001", platformPostId: "333" },
    ]) {
      expect(parseMetaBoostTargetRef(metaBoostTargetRef(post))).toEqual(Option.some(post));
    }
    expect(metaBoostTargetRef(boost)).toBe("111_222");
  });

  it.each(["adset_boost_1", "111", "111_222_333", "ig:9001", "ig:9001:x", ""])(
    "names no post as %p",
    (targetRef) => {
      expect(Option.isNone(parseMetaBoostTargetRef(targetRef))).toBe(true);
    },
  );
});

describe("what an approver reads about a boost", () => {
  const describeBoost = (specJson?: string) =>
    describeAdChange({
      currency: "USD",
      kind: "boostOrganicPost",
      proposedDailyBudgetCents: 5000,
      proposedValue: "Cheap local boost",
      ...(specJson === undefined ? {} : { specJson }),
    }).proposedValue;

  it("is the audience, the days and the payer that run, not the proposer's text", () => {
    expect(describeBoost(JSON.stringify(boost))).toBe("Launch post (US; ages 18-65; 7 days)");
    expect(
      describeBoost(
        JSON.stringify({
          ...targeting({ countries: ["FR", "DE"] }),
          dsaBeneficiary: "Northwind",
          dsaPayor: "Contoso",
          durationDays: 1,
          endTimeIso: "2027-01-06T09:00:00.000Z",
        }),
      ),
    ).toBe("Launch post (FR, DE; ages 18-65; 1 day; for Northwind; paid by Contoso)");
    expect(describeBoost()).toBe("Cheap local boost (US; ages 18-65; until paused)");
  });
});

describe("computeAuthoritativeDailySpendDeltaCents", () => {
  const delta = (
    kind: AdChangeKind,
    live: { readonly campaignActive?: boolean; readonly currentDailyBudgetCents?: number } = {},
  ) => computeAuthoritativeDailySpendDeltaCents({ ...live, kind, proposedDailyBudgetCents: 9000 });
  const running = { campaignActive: true, currentDailyBudgetCents: 4000 };
  const paused = { campaignActive: false, currentDailyBudgetCents: 4000 };

  it.each([
    ["addNegativeKeyword", undefined, 0],
    ["boostOrganicPost", undefined, 0],
    ["createPausedCampaign", undefined, 0],
    ["pauseCampaign", undefined, null],
    ["pauseCampaign", running, -4000],
    ["pauseCampaign", paused, 0],
    ["resumeCampaign", undefined, 9000],
    ["resumeCampaign", running, 0],
    ["resumeCampaign", paused, 4000],
    ["resumeCampaign", { campaignActive: false, currentDailyBudgetCents: 0 }, 9000],
    ["updateBudget", undefined, null],
    ["updateBudget", running, 5000],
    ["updateBudget", { campaignActive: true, currentDailyBudgetCents: 0 }, null],
  ] as const)("is worked out for %s from %p as %p", (kind, live, expected) => {
    expect(delta(kind, live)).toBe(expected);
  });
});

describe("normalizeGoogleCampaignTargetRef", () => {
  it("normalizes bare numeric campaign IDs and accepts matching canonical resource names", () => {
    expect(normalizeGoogleCampaignTargetRef("998877", "123-456-7890")).toEqual({
      canonical: "customers/1234567890/campaigns/998877",
      ok: true,
    });
    expect(
      normalizeGoogleCampaignTargetRef("customers/1234567890/campaigns/998877", "123-456-7890"),
    ).toEqual({
      canonical: "customers/1234567890/campaigns/998877",
      ok: true,
    });
  });

  it("blocks cross-account campaign references and malformed inputs", () => {
    const crossAccount = normalizeGoogleCampaignTargetRef(
      "customers/9999999999/campaigns/998877",
      "123-456-7890",
    );
    expect(crossAccount.ok).toBe(false);
    expect(!crossAccount.ok ? crossAccount.kind : "").toBe("cross_account");

    for (const bad of [
      "",
      "camp_abc",
      "customers/1234567890/campaigns/1' OR '1'='1",
      "customers/1234567890/adGroups/998877",
    ]) {
      const result = normalizeGoogleCampaignTargetRef(bad, "123-456-7890");
      expect(result.ok).toBe(false);
      expect(!result.ok ? result.kind : "").toBe("invalid_format");
    }
  });
});
