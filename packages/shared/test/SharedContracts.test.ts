import { describe, expect, it } from "bun:test";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  computeRoas,
  currencyOffset,
  evaluateBudgetDeltaPct,
  exceedsBudgetChangeLimit,
  Iso4217Currency,
  majorDecimalToMinorUnits,
  metaAmountToMinorUnits,
  microsToMinorUnits,
  minorUnitsToMajorDecimal,
  minorUnitsToMetaAmount,
  minorUnitsToMicros,
} from "../src/Ads.ts";
import {
  AnalyticsDeltaPage,
  OrganicAccountMetricSnapshot,
  OrganicPostMetricSnapshot,
  PaidAdDailyMetric,
} from "../src/Analytics.ts";
import { ApiErrorEnvelope } from "../src/Errors.ts";
import {
  AdAccountId,
  AdCampaignId,
  AdId,
  AdSetId,
  ConnectSessionId,
  ProfileId,
  SocialAccountId,
  WorkspaceId,
} from "../src/Ids.ts";
import { CredentialsMode, PlatformCapabilityState } from "../src/Platforms.ts";
import { extractBlueskyFacets, validateTikTokDisclosures } from "../src/PostText.ts";
import {
  maxYouTubeMoviesThumbnailByteSize,
  maxYouTubeThumbnailByteSize,
} from "../src/TargetOptions.ts";

describe("PR #1 canonical shared contracts", () => {
  it("normalizes 0-decimal, 2-decimal, 3-decimal, and Meta offset-1 currencies without 100x drift", () => {
    expect(currencyOffset("USD")).toBe(100);
    expect(currencyOffset("JPY")).toBe(1);
    expect(currencyOffset("KRW")).toBe(1);
    expect(currencyOffset("KWD")).toBe(1000);
    expect(currencyOffset("BHD")).toBe(1000);
    expect(currencyOffset("JOD")).toBe(1000);
    expect(currencyOffset("KWD", "google")).toBe(1000);
    expect(currencyOffset("BHD", "meta")).toBe(100);
    expect(currencyOffset("JOD", "meta")).toBe(100);
    expect(currencyOffset("KWD", "meta")).toBe(100);
    expect(currencyOffset("OMR", "meta")).toBe(100);
    expect(currencyOffset("TND", "meta")).toBe(100);
    expect(currencyOffset("COP")).toBe(100);
    expect(currencyOffset("CRC")).toBe(100);
    expect(currencyOffset("COP", "meta")).toBe(1);
    expect(currencyOffset("CRC", "meta")).toBe(1);
    expect(currencyOffset("IDR", "meta")).toBe(1);
    expect(currencyOffset("HUF", "meta")).toBe(1);

    // USD ($50.00 = 5000 minor units)
    expect(minorUnitsToMetaAmount(5000, "USD")).toBe(5000);
    expect(minorUnitsToMicros(5000, "USD")).toBe(50_000_000);
    expect(microsToMinorUnits(50_000_000, "USD")).toBe(5000);
    expect(minorUnitsToMajorDecimal(5000, "USD")).toBe(50);
    expect(majorDecimalToMinorUnits(50, "USD")).toBe(5000);

    // JPY (¥5,000 = 5000 minor units, offset=1)
    expect(minorUnitsToMetaAmount(5000, "JPY")).toBe(5000);
    expect(metaAmountToMinorUnits(5000, "JPY")).toBe(5000);
    expect(minorUnitsToMicros(5000, "JPY")).toBe(5_000_000_000);
    expect(microsToMinorUnits(5_000_000_000, "JPY")).toBe(5000);
    expect(minorUnitsToMajorDecimal(5000, "JPY")).toBe(5000);
    expect(majorDecimalToMinorUnits(5000, "JPY")).toBe(5000);

    // All 11 documented Meta offset-1 currencies map to Meta offset 1
    for (const code of [
      "CLP",
      "COP",
      "CRC",
      "HUF",
      "IDR",
      "ISK",
      "JPY",
      "KRW",
      "PYG",
      "TWD",
      "VND",
    ] as const) {
      expect(currencyOffset(code, "meta")).toBe(1);
    }

    // Meta offset-1 overrides (COP, CRC, HUF, IDR): canonical ISO offset is 100, Meta budget integer offset is 1
    for (const code of ["COP", "CRC", "HUF", "IDR"] as const) {
      expect(majorDecimalToMinorUnits(50_000, code)).toBe(5_000_000);
      expect(minorUnitsToMetaAmount(5_000_000, code)).toBe(50_000);
      expect(metaAmountToMinorUnits(50_000, code)).toBe(5_000_000);
    }

    // CRC specific regression: CRC 5,000.00 = 500,000 canonical minor units <-> 5,000 Meta offset-1 units
    expect(minorUnitsToMetaAmount(500_000, "CRC")).toBe(5_000);
    expect(metaAmountToMinorUnits(5_000, "CRC")).toBe(500_000);

    // Three-decimal currencies (BHD, JOD, KWD, OMR, TND): canonical ISO offset is 1000, Meta offset is 100 (10x scaling)
    for (const code of ["BHD", "JOD", "KWD", "OMR", "TND"] as const) {
      expect(currencyOffset(code)).toBe(1000);
      expect(currencyOffset(code, "meta")).toBe(100);
      expect(minorUnitsToMetaAmount(10_000, code)).toBe(1_000);
      expect(metaAmountToMinorUnits(1_000, code)).toBe(10_000);
    }

    // KWD (12.345 KWD = 12345 minor units, offset=1000; Meta uses offset=100 -> 1235 rounded)
    expect(minorUnitsToMetaAmount(12_345, "KWD")).toBe(1_235);
    expect(metaAmountToMinorUnits(1_234, "KWD")).toBe(12_340);
    expect(minorUnitsToMicros(12_345, "KWD")).toBe(12_345_000);
    expect(microsToMinorUnits(12_345_000, "KWD")).toBe(12_345);
    expect(minorUnitsToMajorDecimal(12_345, "KWD")).toBe(12.345);
    expect(majorDecimalToMinorUnits(12.345, "KWD")).toBe(12_345);

    // ROAS ratio is dimensionless and rounded to 4 decimals
    expect(computeRoas(17_500, 5000)).toBe(3.5);
    expect(computeRoas(10_000, 3000)).toBe(3.3333);
    expect(computeRoas(null, 5000)).toBeNull();
    expect(computeRoas(10_000, 0)).toBeNull();
    expect(Option.isSome(Schema.decodeOption(Iso4217Currency)("EUR"))).toBe(true);
    expect(Option.isNone(Schema.decodeOption(Iso4217Currency)("usd"))).toBe(true);
  });

  it("evaluates split learning-phase warning (20%) vs hard-block 24h budget delta (50%)", () => {
    const safe = evaluateBudgetDeltaPct({
      currentBudgetMinorUnits: 10_000,
      proposedBudgetMinorUnits: 11_500,
    });
    expect(safe.deltaPct).toBe(15);
    expect(safe.triggersLearningPhaseWarning).toBe(false);
    expect(safe.exceedsHardCap).toBe(false);

    const warnOnly = evaluateBudgetDeltaPct({
      currentBudgetMinorUnits: 10_000,
      proposedBudgetMinorUnits: 13_000,
    });
    expect(warnOnly.deltaPct).toBe(30);
    expect(warnOnly.triggersLearningPhaseWarning).toBe(true);
    expect(warnOnly.exceedsHardCap).toBe(false);

    const hardBlock = evaluateBudgetDeltaPct({
      currentBudgetMinorUnits: 10_000,
      proposedBudgetMinorUnits: 16_000,
    });
    expect(hardBlock.deltaPct).toBe(60);
    expect(hardBlock.triggersLearningPhaseWarning).toBe(true);
    expect(hardBlock.exceedsHardCap).toBe(true);
  });

  it("limits a budget change to the whole cent, and refuses one from an unknown budget", () => {
    expect(
      exceedsBudgetChangeLimit({
        baselineMinorUnits: 10_000,
        maxDeltaPct: 50,
        proposedMinorUnits: 15_000,
      }),
    ).toBe(false);
    expect(
      exceedsBudgetChangeLimit({
        baselineMinorUnits: 10_000,
        maxDeltaPct: 50,
        proposedMinorUnits: 15_001,
      }),
    ).toBe(true);
    expect(
      exceedsBudgetChangeLimit({
        baselineMinorUnits: 10_000,
        maxDeltaPct: 50,
        proposedMinorUnits: 5000,
      }),
    ).toBe(false);
    expect(
      exceedsBudgetChangeLimit({
        baselineMinorUnits: 10_000,
        maxDeltaPct: 50,
        proposedMinorUnits: 4999,
      }),
    ).toBe(true);
    expect(
      exceedsBudgetChangeLimit({ baselineMinorUnits: 0, maxDeltaPct: 50, proposedMinorUnits: 0 }),
    ).toBe(true);
  });

  it("extracts portable UTF-8 byte-offset Bluesky facets across emoji, CJK, links, hashtags, and mentions", () => {
    const text = "🚀 こんにちは @alice.bsky.social check https://peal.social/docs! #EffectTS";
    const facets = extractBlueskyFacets(text, {
      "alice.bsky.social": "did:plc:alice123",
    });

    expect(facets.length).toBe(3);

    const bytes = new TextEncoder().encode(text);
    const slice = (start: number, end: number) => new TextDecoder().decode(bytes.slice(start, end));

    expect(facets[0]?.features[0]).toEqual({
      $type: "app.bsky.richtext.facet#mention",
      did: "did:plc:alice123",
    });
    expect(slice(facets[0]?.index.byteStart ?? 0, facets[0]?.index.byteEnd ?? 0)).toBe(
      "@alice.bsky.social",
    );

    expect(facets[1]?.features[0]).toEqual({
      $type: "app.bsky.richtext.facet#link",
      uri: "https://peal.social/docs",
    });
    expect(slice(facets[1]?.index.byteStart ?? 0, facets[1]?.index.byteEnd ?? 0)).toBe(
      "https://peal.social/docs",
    );

    expect(facets[2]?.features[0]).toEqual({
      $type: "app.bsky.richtext.facet#tag",
      tag: "EffectTS",
    });
    expect(slice(facets[2]?.index.byteStart ?? 0, facets[2]?.index.byteEnd ?? 0)).toBe("#EffectTS");

    const punctFacets = extractBlueskyFacets(
      "Docs https://peal.social/docs. Pricing https://peal.social/pricing, wow https://peal.social/go! Why https://peal.social/faq? More https://peal.social/a; Note https://peal.social/b:",
    );
    expect(
      punctFacets.map((facet) =>
        facet.features[0]?.$type === "app.bsky.richtext.facet#link" ? facet.features[0].uri : "",
      ),
    ).toEqual([
      "https://peal.social/docs",
      "https://peal.social/pricing",
      "https://peal.social/go",
      "https://peal.social/faq",
      "https://peal.social/a",
      "https://peal.social/b",
    ]);
  });

  it("validates TikTok audit disclosures and 50 MiB / 2 MiB YouTube thumbnail limits", () => {
    expect(maxYouTubeThumbnailByteSize).toBe(50 * 1024 * 1024);
    expect(maxYouTubeMoviesThumbnailByteSize).toBe(2 * 1024 * 1024);

    const bad = validateTikTokDisclosures({
      brandContent: true,
      commercialContent: true,
      photoTitle: "a".repeat(91),
      platform: "tiktok",
      privacyLevel: "SELF_ONLY",
    });
    expect(bad.map((issue) => issue.code)).toEqual([
      "tiktok_branded_content_cannot_be_private",
      "tiktok_photo_title_too_long",
    ]);

    const incomplete = validateTikTokDisclosures({
      commercialContent: true,
      platform: "tiktok",
      privacyLevel: "PUBLIC_TO_EVERYONE",
    });
    expect(incomplete.map((issue) => issue.code)).toEqual([
      "tiktok_commercial_disclosure_incomplete",
    ]);

    const missingPrivacy = validateTikTokDisclosures({
      deliveryMode: "directPost",
      platform: "tiktok",
    });
    expect(missingPrivacy.map((issue) => issue.code)).toEqual(["tiktok_privacy_level_required"]);
  });

  it("validates new IDs, capability states, canonical errors, and strictly separated nullable analytics schemas", () => {
    expect(Option.isSome(Schema.decodeOption(ProfileId)("prf_acme_01"))).toBe(true);
    expect(Option.isSome(Schema.decodeOption(ConnectSessionId)("cs_01"))).toBe(true);
    expect(Option.isSome(Schema.decodeOption(AdSetId)("adset_01"))).toBe(true);
    expect(Option.isSome(Schema.decodeOption(AdId)("ad_01"))).toBe(true);
    expect(Option.isSome(Schema.decodeOption(PlatformCapabilityState)("byo_only"))).toBe(true);
    expect(Option.isSome(Schema.decodeOption(CredentialsMode)("byo_credentials"))).toBe(true);

    const maybeError = Schema.decodeOption(ApiErrorEnvelope)({
      error: {
        code: "HUMAN_SESSION_REQUIRED",
        hint: "Approve via first-party web session.",
        message: "Interactive human approval required.",
        retryable: false,
      },
    });
    expect(Option.isSome(maybeError)).toBe(true);

    const iso = DateTime.formatIso(DateTime.makeUnsafe("2026-12-20T12:00:00Z"));
    const rawOrganicPost = {
      avgWatchTimeMs: null,
      clicks: null,
      comments: 4,
      completionRate: null,
      connectionId: SocialAccountId.make("conn_bsky_1"),
      granularity: "lifetime" as const,
      impressions: null,
      isFinalized: true,
      likes: 22,
      organizationId: WorkspaceId.make("ws_1"),
      platform: "bluesky" as const,
      platformPostId: "at://did:plc:abc/app.bsky.feed.post/1",
      postId: null,
      profileId: ProfileId.make("prf_1"),
      quotes: 1,
      reach: null,
      saves: 3,
      scope: "organic" as const,
      shares: 5,
      snapshotDate: "2026-12-20",
      syncedAt: iso,
      views: null,
      watchTimeMs: null,
    };
    const rawOrganicAccount = {
      connectionId: SocialAccountId.make("conn_bsky_1"),
      followersCount: 1200,
      followersDelta: 12,
      impressions: null,
      isFinalized: true,
      organizationId: WorkspaceId.make("ws_1"),
      platform: "bluesky" as const,
      profileId: ProfileId.make("prf_1"),
      profileViews: null,
      reach: null,
      scope: "organic" as const,
      snapshotDate: "2026-12-20",
      syncedAt: iso,
      views: null,
      websiteClicks: null,
    };
    const rawPaidRow = {
      adAccountId: AdAccountId.make("adacct_meta_1"),
      adId: AdId.make("ad_1"),
      adSetId: AdSetId.make("adset_1"),
      attributionWindow: "1d_view_7d_click" as const,
      campaignId: AdCampaignId.make("camp_1"),
      clicks: 42,
      conversionAction: "purchase",
      conversionValueMinorUnits: 25_000,
      conversions: 5,
      cpcMinorUnits: 119,
      cpmMinorUnits: 500,
      ctr: 0.0042,
      currency: "EUR",
      day: "2026-12-20",
      impressions: 10_000,
      isFinalized: false,
      linkedPostId: null,
      nativeBoostPostRef: "17891234567890",
      network: "meta" as const,
      organizationId: WorkspaceId.make("ws_1"),
      profileId: ProfileId.make("prf_1"),
      reach: 8400,
      roas: 5,
      scope: "paid" as const,
      spendMinorUnits: 5000,
      syncedAt: iso,
    };

    expect(Option.isSome(Schema.decodeOption(OrganicPostMetricSnapshot)(rawOrganicPost))).toBe(
      true,
    );
    expect(
      Option.isSome(Schema.decodeOption(OrganicAccountMetricSnapshot)(rawOrganicAccount)),
    ).toBe(true);
    expect(Option.isSome(Schema.decodeOption(PaidAdDailyMetric)(rawPaidRow))).toBe(true);

    const maybePage = Schema.decodeOption(AnalyticsDeltaPage)({
      cursor: "0",
      hasMore: false,
      nextCursor: "42",
      organicAccounts: [rawOrganicAccount],
      organicPosts: [rawOrganicPost],
      paidAds: [rawPaidRow],
      paidAdsIncluded: true,
      strictSeparationInvariant: "organic_and_paid_never_blended",
    });
    expect(Option.isSome(maybePage)).toBe(true);
  });
});
