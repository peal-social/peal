import { DateTime } from "effect";

import {
  AdAccountSchema,
  AdAccountsToConnectSchema,
  AdAuditPageSchema,
  AdCampaignReportSchema,
  AdConnectionSchema,
  AdInsightReportSchema,
  AdReportSchema,
  AdSignInCallbackSchema,
  AdSignInResultSchema,
  AdSignInSchema,
  AdSpendingDecisionSchema,
  AdSpendingSchema,
  AdsStatusSchema,
  BoostDetailSchema,
  BoostPageSchema,
  BoostQuoteSchema,
  BoostSchema,
  NewBoostSchema,
  PostAdPerformanceSchema,
  ReachableAdAccountSchema,
} from "./ads.ts";
import type { AdAccount, Boost, NewBoost, PaidTotals } from "./ads.ts";
import {
  AnalyticsDashboardSchema,
  AnalyticsSummarySchema,
  BestTimesSchema,
  CalendarDaySchema,
  ChannelSeriesSchema,
  PostAnalyticsSchema,
} from "./analytics.ts";
import type { DashboardTotals, PostMetrics, TopPost } from "./analytics.ts";
import { example } from "./component-example.ts";
import type { ComponentExample } from "./component-example.ts";
import {
  ShortLinkPageSchema,
  ShortLinkReportSchema,
  ShortLinkSettingsSchema,
  ShortLinkStatusSchema,
} from "./short-links.ts";
import type { ShortLink } from "./short-links.ts";

const at = (instant: string) => DateTime.makeUnsafe(instant);

const workspaceUser = "019a3f2b-6c1d-7a42-8e5f-1b2c3d4e5f60";
const connectionId = "019a4b10-2e3f-7c41-9a5b-6c7d8e9f0a12";
const accountId = "019a4b12-7d8e-7f10-8b2c-3d4e5f6a7b8c";
const boostId = "019a6d21-4b5c-7e60-9f1a-2b3c4d5e6f70";
const postId = "019a5c33-8e9f-7a10-b2c3-d4e5f6a7b8c9";
const channelId = "019a2e44-1f2a-7b30-8c4d-5e6f7a8b9c0d";
const secondChannelId = "019a2e45-3a4b-7c50-9d6e-7f8a9b0c1d2e";
const targetId = "019a5c34-9fa0-7b21-83d4-e5f6a7b8c9d0";
const linkId = "019a6e55-2c3d-7d41-a5e6-f7a8b9c0d1e2";

const adAccount: AdAccount = {
  access: "working",
  amountSpent: 84_210,
  capabilities: { ads: true, boosts: true, reach: true, results: true },
  connectedAt: at("2026-11-04T10:12:00Z"),
  connectionId,
  currency: "EUR",
  externalId: "act_4815162342",
  id: accountId,
  minorUnitDigits: 2,
  monthlyCeiling: 50_000,
  name: "Harbour Coffee ads",
  network: "meta",
  newAdsUntrackedUntil: null,
  reachedThrough: null,
  spendCap: 500_000,
  spendingEnabled: true,
  status: "active",
  syncedAt: at("2026-11-29T08:43:00Z"),
  timeZone: "Europe/Paris",
  unreachableSince: null,
};

const paidTotals: PaidTotals = {
  clicks: 412,
  impressions: 18_250,
  reach: 9870,
  results: 655,
  spend: 4380,
};

const newBoost: NewBoost = {
  accountId,
  audience: { ageMax: 45, ageMin: 25, countries: ["FR", "BE"] },
  beneficiary: "Harbour Coffee",
  budget: { amount: 5000, kind: "total" },
  channelId,
  currency: "EUR",
  endsAt: at("2026-12-06T09:00:00Z"),
  payer: "Harbour Coffee",
  postId,
  specialAdCategory: "none",
  startsAt: at("2026-11-30T09:00:00Z"),
};

const boost: Boost = {
  accountId,
  audience: { ageMax: 45, ageMin: 25, countries: ["FR", "BE"] },
  beneficiary: "Harbour Coffee",
  budget: { amount: 5000, kind: "total" },
  channelId,
  committed: 5000,
  createdAt: at("2026-11-29T14:02:00Z"),
  currency: "EUR",
  endsAt: at("2026-12-06T09:00:00Z"),
  failureReason: null,
  id: boostId,
  networkCode: null,
  objective: "engagement",
  payer: "Harbour Coffee",
  platform: "facebook",
  postId,
  startsAt: at("2026-11-30T09:00:00Z"),
  state: "active",
  stateAt: at("2026-11-30T09:00:12Z"),
  updatedAt: at("2026-11-30T09:00:12Z"),
};

const postMetrics: PostMetrics = {
  clicks: 38,
  impressions: 5120,
  likes: 214,
  quotes: null,
  reach: 3960,
  replies: 27,
  reposts: 19,
  saves: 11,
};

const topPost: TopPost = {
  channelId,
  engagement: 260,
  metrics: postMetrics,
  permalink: "https://example.com/harbourcoffee/posts/1029",
  postId,
  publishedAt: at("2026-11-12T08:30:00Z"),
  targetId,
};

const dashboardTotals: DashboardTotals = {
  clicks: 96,
  engagement: 1184,
  impressions: 24_800,
  likes: 902,
  posts: 18,
  quotes: 14,
  reach: 17_300,
  replies: 141,
  reposts: 127,
  saves: 33,
};

const previousTotals: DashboardTotals = {
  clicks: 71,
  engagement: 958,
  impressions: 20_150,
  likes: 731,
  posts: 15,
  quotes: 9,
  reach: 14_020,
  replies: 118,
  reposts: 100,
  saves: 25,
};

const comparison = {
  followers: { current: 4812, gained: 236 },
  previousFollowers: { current: 4576, gained: 198 },
  previousKept: true,
  previousTotals,
  totals: dashboardTotals,
};

const shortLink: ShortLink = {
  channelId,
  clicks: 148,
  createdAt: at("2026-11-12T08:30:04Z"),
  destination: "https://example.com/menu/winter",
  disabled: false,
  id: linkId,
  part: 0,
  postId,
  shortUrl: "https://example.com/l/k3Xq9",
  targetId,
};

const shortLinkPeriod = { from: "2026-10-31", to: "2026-11-29" };

/**
 * Examples of the components of the `ads`, `analytics` and `links`
 * namespaces.
 */
export const adsExamples: readonly ComponentExample[] = [
  example("AdsStatus", AdsStatusSchema, {
    mode: "spend",
    networks: ["meta", "google"],
  }),
  example("AdConnection", AdConnectionSchema, {
    access: "working",
    createdAt: at("2026-11-04T10:09:00Z"),
    expiresAt: at("2027-01-03T10:09:00Z"),
    grantedBy: workspaceUser,
    id: connectionId,
    maySpend: true,
    network: "meta",
  }),
  example("AdSignIn", AdSignInSchema, {
    authorizationUrl:
      "https://example.com/oauth/authorize?client_id=synthetic&state=synthetic-state",
  }),
  example("AdSignInCallback", AdSignInCallbackSchema, {
    code: "synthetic-authorization-code",
    state: "synthetic-state",
  }),
  example("ReachableAdAccount", ReachableAdAccountSchema, {
    connected: false,
    currency: "EUR",
    externalId: "act_4815162342",
    name: "Harbour Coffee ads",
    spendCap: 500_000,
    status: "active",
    timeZone: "Europe/Paris",
    unsupported: null,
  }),
  example("AdSignInResult", AdSignInResultSchema, {
    accounts: [
      {
        connected: false,
        currency: "EUR",
        externalId: "act_4815162342",
        name: "Harbour Coffee ads",
        spendCap: 500_000,
        status: "active",
        timeZone: "Europe/Paris",
        unsupported: null,
      },
    ],
    connection: {
      access: "working",
      createdAt: at("2026-11-04T10:09:00Z"),
      expiresAt: at("2027-01-03T10:09:00Z"),
      grantedBy: workspaceUser,
      id: connectionId,
      maySpend: true,
      network: "meta",
    },
  }),
  example("AdAccountsToConnect", AdAccountsToConnectSchema, {
    externalIds: ["act_4815162342"],
  }),
  example("AdAccount", AdAccountSchema, adAccount),
  example("AdSpending", AdSpendingSchema, {
    account: adAccount,
    committedThisMonth: 17_500,
  }),
  example("AdSpendingDecision", AdSpendingDecisionSchema, {
    enabled: true,
    monthlyCeiling: { amount: 50_000, currency: "EUR" },
  }),
  example("AdCampaignReport", AdCampaignReportSchema, {
    account: adAccount,
    from: "2026-10-31",
    rows: [
      {
        dailyBudget: 1500,
        endsAt: null,
        externalId: "120210000000000001",
        kind: null,
        name: "Winter menu",
        objective: "traffic",
        rawStatus: "ACTIVE",
        startsAt: at("2026-11-01T00:00:00Z"),
        status: "active",
        syncedAt: at("2026-11-29T08:43:00Z"),
        totalBudget: null,
        totals: paidTotals,
      },
    ],
    to: "2026-11-29",
  }),
  example("AdReport", AdReportSchema, {
    account: adAccount,
    from: "2026-10-31",
    rows: [
      {
        adSetExternalId: "120210000000000002",
        campaignExternalId: "120210000000000001",
        externalId: "120210000000000003",
        name: "Winter menu, carousel",
        postId,
        rawStatus: "ACTIVE",
        status: "active",
        totals: paidTotals,
      },
    ],
    to: "2026-11-29",
  }),
  example("AdInsightReport", AdInsightReportSchema, {
    account: adAccount,
    from: "2026-11-28",
    rows: [
      {
        day: "2026-11-28",
        totals: {
          clicks: 51,
          impressions: 2310,
          reach: 1640,
          results: 83,
          spend: 590,
        },
      },
      {
        day: "2026-11-29",
        totals: {
          clicks: 47,
          impressions: 2105,
          reach: 1512,
          results: 76,
          spend: 545,
        },
      },
    ],
    to: "2026-11-29",
  }),
  example("NewBoost", NewBoostSchema, newBoost),
  example("BoostQuote", BoostQuoteSchema, {
    capRoom: null,
    ceiling: 50_000,
    commitment: 5000,
    committed: 12_500,
    currency: "EUR",
    days: 7,
    endsAt: at("2026-12-06T09:00:00Z"),
    minorUnitDigits: 2,
    startsAt: at("2026-11-30T09:00:00Z"),
  }),
  example("Boost", BoostSchema, boost),
  example("BoostDetail", BoostDetailSchema, {
    boost,
    steps: [
      {
        finishedAt: at("2026-11-29T14:02:03Z"),
        networkCode: null,
        outcome: "done",
        startedAt: at("2026-11-29T14:02:02Z"),
        step: "createCampaign",
      },
      {
        finishedAt: at("2026-11-30T09:00:12Z"),
        networkCode: null,
        outcome: "done",
        startedAt: at("2026-11-30T09:00:10Z"),
        step: "activateCampaign",
      },
    ],
  }),
  example("BoostPage", BoostPageSchema, { boosts: [boost], nextCursor: null }),
  example("PostAdPerformance", PostAdPerformanceSchema, {
    boosts: [boost],
    organic: [
      {
        channelId,
        impressions: 5120,
        likes: 214,
        readAt: at("2026-11-29T06:00:00Z"),
        replies: 27,
        reposts: 19,
      },
    ],
    paid: [{ account: adAccount, ads: 1, totals: paidTotals }],
  }),
  example("AdAuditPage", AdAuditPageSchema, {
    entries: [
      {
        accountId,
        action: "boostRequested",
        amounts: { budget: 5000, committed: 5000 },
        at: at("2026-11-29T14:02:00Z"),
        boostId,
        by: { id: workspaceUser, kind: "user", viaClient: null },
        currency: "EUR",
        id: "019a6d22-5c6d-7f71-8a2b-3c4d5e6f7a81",
      },
      {
        accountId,
        action: "ceilingChanged",
        amounts: { ceiling: 50_000, previousCeiling: 30_000 },
        at: at("2026-11-20T16:45:00Z"),
        boostId: null,
        by: { id: workspaceUser, kind: "user", viaClient: null },
        currency: "EUR",
        id: "019a4b13-8e9f-7021-9c3d-4e5f6a7b8c9d",
      },
    ],
    nextCursor: null,
  }),
  example("CalendarDay", CalendarDaySchema, "2026-11-29"),
  example("PostAnalytics", PostAnalyticsSchema, {
    postId,
    targets: [
      {
        channelId,
        collecting: true,
        lastCollectedAt: at("2026-11-29T06:00:00Z"),
        latest: postMetrics,
        permalink: "https://example.com/harbourcoffee/posts/1029",
        publishedAt: at("2026-11-12T08:30:00Z"),
        snapshots: [
          {
            collectedAt: at("2026-11-12T09:30:00Z"),
            metrics: {
              clicks: 4,
              impressions: 610,
              likes: 31,
              quotes: null,
              reach: 520,
              replies: 3,
              reposts: 2,
              saves: 1,
            },
          },
          { collectedAt: at("2026-11-29T06:00:00Z"), metrics: postMetrics },
        ],
        targetId,
      },
    ],
  }),
  example("AnalyticsSummary", AnalyticsSummarySchema, {
    channels: [
      {
        channelId,
        impressions: 24_800,
        likes: 902,
        posts: 18,
        quotes: 14,
        replies: 141,
        reposts: 127,
      },
    ],
    days: [
      { date: "2026-11-28", likes: 41, quotes: 1, replies: 6, reposts: 5 },
      { date: "2026-11-29", likes: 37, quotes: 0, replies: 4, reposts: 3 },
    ],
    from: "2026-11-28",
    timeZone: "Europe/Paris",
    to: "2026-11-29",
    topPosts: [topPost],
    totals: {
      impressions: 24_800,
      likes: 902,
      posts: 18,
      quotes: 14,
      replies: 141,
      reposts: 127,
    },
  }),
  example("AnalyticsDashboard", AnalyticsDashboardSchema, {
    ...comparison,
    channels: [{ ...comparison, channelId, platform: "instagram" }],
    days: [
      {
        date: "2026-11-28",
        followers: 4801,
        likes: 41,
        quotes: 1,
        reach: 1220,
        replies: 6,
        reposts: 5,
        views: 1870,
      },
      {
        date: "2026-11-29",
        followers: 4812,
        likes: 37,
        quotes: 0,
        reach: 1105,
        replies: 4,
        reposts: 3,
        views: 1690,
      },
    ],
    from: "2026-11-23",
    platforms: [{ ...comparison, platform: "instagram" }],
    previous: { from: "2026-11-16", to: "2026-11-22" },
    timeZone: "Europe/Paris",
    to: "2026-11-29",
    topPosts: [topPost],
  }),
  example("ChannelSeries", ChannelSeriesSchema, {
    channelId,
    days: [
      {
        date: "2026-11-28",
        followers: 4801,
        following: 312,
        likes: 41,
        posts: 386,
        quotes: 1,
        reach: 1220,
        replies: 6,
        reposts: 5,
        views: 1870,
      },
      {
        date: "2026-11-29",
        followers: 4812,
        following: 313,
        likes: 37,
        posts: 387,
        quotes: 0,
        reach: 1105,
        replies: 4,
        reposts: 3,
        views: 1690,
      },
    ],
    followers: { current: 4812, gained: 11 },
    from: "2026-11-28",
    platform: "instagram",
    timeZone: "Europe/Paris",
    to: "2026-11-29",
    totals: dashboardTotals,
  }),
  example("BestTimes", BestTimesSchema, {
    best: [{ hour: 8, median: 42, posts: 6, weekday: "tuesday" }],
    buckets: [
      { hour: 8, median: 42, posts: 6, weekday: "tuesday" },
      { hour: 18, median: null, posts: 2, weekday: "thursday" },
    ],
    channelId: secondChannelId,
    counted: true,
    days: 90,
    enough: true,
    from: "2026-09-01",
    minimumPosts: 20,
    minimumPostsPerHour: 3,
    platform: "mastodon",
    posts: 41,
    recent: 2,
    timeZone: "Europe/Paris",
    to: "2026-11-29",
  }),
  example("ShortLinkStatus", ShortLinkStatusSchema, {
    available: true,
    base: "https://example.com/l/",
    byDefault: true,
    shortLength: 27,
  }),
  example("ShortLinkSettings", ShortLinkSettingsSchema, { byDefault: true }),
  example("ShortLinkPage", ShortLinkPageSchema, {
    items: [shortLink],
    nextCursor: null,
    period: shortLinkPeriod,
  }),
  example("ShortLinkReport", ShortLinkReportSchema, {
    days: [
      { clicks: 9, day: "2026-11-28" },
      { clicks: 6, day: "2026-11-29" },
    ],
    link: shortLink,
    period: { from: "2026-11-28", to: "2026-11-29" },
  }),
];
