import { Memory } from "@alchemy.run/better-auth/Memory";
import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Headers from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { Generation } from "peal-domain-social-accounts/Token/Generation";
import { socialPlatformInsightsFromReaders } from "../../src/Analytics/SocialPlatformInsights.ts";
import { AuthLive, inMemorySecret } from "../../src/Auth/Auth.ts";
import { servePeal } from "../../src/Http.ts";
import { outsideInMemory } from "../../src/Outside.ts";
import { hostPeal, MemoryStores } from "../../src/PealLive.ts";
import { linkedinDeepInsights } from "../../src/Platforms/LinkedIn/LinkedInDeepInsights.ts";
import {
  defaultLinkedInVersion,
  type LinkedInSettings,
} from "../../src/Platforms/LinkedIn/LinkedInSettings.ts";
import { PlatformHttp, type PlatformAnswer } from "../../src/Platforms/PlatformHttp.ts";
import { snapchatHosts, type SnapchatSettings } from "../../src/Platforms/Snapchat/SnapchatApi.ts";
import { snapchatMetrics } from "../../src/Platforms/Snapchat/SnapchatMetrics.ts";
import { tiktokHosts, type TikTokSettings } from "../../src/Platforms/TikTok/TikTokApi.ts";
import { tiktokDeepInsights } from "../../src/Platforms/TikTok/TikTokDeepInsights.ts";
import { claimOf } from "../../src/SocialAccounts/Connect.ts";
import { TokenVault } from "../../src/SocialAccounts/TokenVault.ts";
import { browser, keyOf, openWorkspace } from "../accounts.ts";
import { ports } from "../support.ts";
import { socialAccountId } from "./support.ts";

const okJson = (body: unknown, status = 200): PlatformAnswer => ({
  status,
  headers: { "content-type": "application/json" },
  body: new TextEncoder().encode(JSON.stringify(body)),
});

const snapSettings: SnapchatSettings = {
  clientId: "synthetic-snap-client",
  clientSecret: Redacted.make("synthetic-snap-secret"),
  accounts: snapchatHosts.accounts,
  api: snapchatHosts.api,
};

const liSettings: LinkedInSettings = {
  profiles: null,
  pages: {
    clientId: "synthetic-li-client",
    clientSecret: Redacted.make("synthetic-li-secret"),
  },
  api: new URL("https://api.linkedin.com"),
  authorization: new URL("https://www.linkedin.com/oauth/v2/authorization"),
  token: new URL("https://www.linkedin.com/oauth/v2/accessToken"),
  version: defaultLinkedInVersion,
  inbox: false,
  dailyCommentCalls: { app: 200, perMember: 40 },
  processingPoll: Duration.seconds(1),
  processingPolls: 1,
};

const ttSettings: TikTokSettings = {
  clientKey: "synthetic-tt-key",
  clientSecret: Redacted.make("synthetic-tt-secret"),
  api: tiktokHosts.api,
  authorization: tiktokHosts.authorization,
  pullFrom: Option.none(),
};

const platformHttpStub = Layer.succeed(PlatformHttp, {
  send: (request) => {
    const { pathname } = request.url;

    // Snapchat Spotlight stats + public profile
    if (pathname.includes("/spotlights/snap_missing/stats")) {
      return Effect.succeed(okJson({ request_status: "ERROR" }, 404));
    }
    if (pathname.includes("/spotlights/snap_partial/stats")) {
      return Effect.succeed(
        okJson({
          request_status: "SUCCESS",
          total_stats: [{ total_stat: { stats: { views: 410, shares: 9 } } }],
        }),
      );
    }
    if (pathname.includes("/spotlights/snap_1/stats")) {
      return Effect.succeed(
        okJson({
          request_status: "SUCCESS",
          total_stats: [
            {
              total_stat: {
                stats: { views: 12_500, reach: 9_800, shares: 240, favorites: 610, comments: 45 },
              },
            },
          ],
        }),
      );
    }
    if (pathname.endsWith("/v1/public_profiles/11111111-1111-4111-8111-111111111111/stats")) {
      return Effect.succeed(
        okJson({
          request_status: "SUCCESS",
          timeseries_stats: [
            {
              timeseries_stat: {
                timeseries: [
                  { start_time: "2026-11-01T00:00:00Z", stats: { views: 5000, reach: 3800 } },
                  { start_time: "2026-11-02T00:00:00Z", stats: { views: 6200 } },
                ],
              },
            },
          ],
        }),
      );
    }
    if (pathname.endsWith("/v1/public_profiles/11111111-1111-4111-8111-111111111111")) {
      return Effect.succeed(
        okJson({
          request_status: "SUCCESS",
          public_profile: { subscriber_count: 14_200 },
        }),
      );
    }

    // LinkedIn Organization share/page/follower statistics & social metadata
    if (pathname.includes("/rest/organizationalEntityShareStatistics")) {
      return Effect.succeed(
        okJson({
          elements: [
            {
              totalShareStatistics: {
                impressionCount: 4000,
                uniqueImpressionsCount: 3100,
                clickCount: 220,
                likeCount: 150,
                commentCount: 25,
                shareCount: 18,
                engagement: 0.10325,
              },
            },
          ],
        }),
      );
    }
    if (pathname.includes("/rest/organizationPageStatistics")) {
      return Effect.succeed(
        okJson({
          elements: [
            {
              totalPageStatistics: {
                views: { allPageViews: { pageViews: 840, uniquePageViews: 610 } },
              },
            },
          ],
        }),
      );
    }
    if (pathname.includes("/rest/organizationalEntityFollowerStatistics")) {
      return Effect.succeed(
        okJson({
          elements: [
            {
              followerCountsBySeniority: [
                {
                  seniority: "urn:li:seniority:4",
                  followerCounts: { organicFollowerCount: 520, paidFollowerCount: 30 },
                },
              ],
              followerCountsByIndustry: [
                {
                  industry: "urn:li:industry:4",
                  followerCounts: { organicFollowerCount: 680, paidFollowerCount: 0 },
                },
              ],
              followerCountsByFunction: [
                {
                  function: "urn:li:function:8",
                  followerCounts: { organicFollowerCount: 410, paidFollowerCount: 15 },
                },
              ],
              followerCountsByGeoCountry: [
                {
                  geo: "urn:li:geo:103644278",
                  followerCounts: { organicFollowerCount: 900, paidFollowerCount: 50 },
                },
              ],
              followerCountsByStaffCountRange: [
                {
                  staffCountRange: "SIZE_51_TO_200",
                  followerCounts: { organicFollowerCount: 320, paidFollowerCount: 10 },
                },
              ],
            },
          ],
        }),
      );
    }
    if (pathname.includes("/rest/socialMetadata/")) {
      return Effect.succeed(
        okJson({
          commentSummary: { count: 14, topLevelCount: 9 },
          reactionSummaries: {
            LIKE: { reactionType: "LIKE", count: 80 },
            PRAISE: { reactionType: "PRAISE", count: 22 },
            EMPATHY: { reactionType: "EMPATHY", count: 11 },
            INTEREST: { reactionType: "INTEREST", count: 7 },
            APPRECIATION: { reactionType: "APPRECIATION", count: 4 },
            ENTERTAINMENT: { reactionType: "ENTERTAINMENT", count: 2 },
          },
        }),
      );
    }

    // TikTok Display API & Business Account API
    if (pathname.includes("/v2/user/info/")) {
      return Effect.succeed(
        okJson({
          data: {
            user: {
              follower_count: 28_500,
              following_count: 140,
              likes_count: 420_000,
              video_count: 86,
            },
          },
          error: { code: "ok" },
        }),
      );
    }
    if (pathname.includes("/v2/video/list/")) {
      const nov2 = Math.floor(Date.parse("2026-11-02T12:00:00Z") / 1000);
      const oct1 = Math.floor(Date.parse("2026-10-01T12:00:00Z") / 1000);
      return Effect.succeed(
        okJson({
          data: {
            videos: [
              {
                id: "tt_v1",
                create_time: nov2,
                view_count: 15_000,
                like_count: 1_200,
                comment_count: 95,
                share_count: 60,
              },
              {
                id: "tt_old",
                create_time: oct1,
                view_count: 99_999,
                like_count: 9_999,
                comment_count: 999,
                share_count: 999,
              },
            ],
          },
          error: { code: "ok" },
        }),
      );
    }
    if (pathname.includes("/v2/business/get/")) {
      return Effect.succeed(
        okJson({
          data: {
            audience_genders: [
              { gender: "Female", percentage: 0.58 },
              { gender: "Male", percentage: 0.42 },
            ],
            audience_countries: [
              { country: "US", percentage: 0.46 },
              { country: "GB", percentage: 0.19 },
            ],
            audience_ages: [
              { age: "18-24", percentage: 0.51 },
              { age: "25-34", percentage: 0.34 },
            ],
          },
          error: { code: "ok" },
        }),
      );
    }

    return Effect.succeed(okJson({}));
  },
});

const range = {
  from: CalendarDay.make("2026-11-01"),
  to: CalendarDay.make("2026-11-10"),
};

describe("Snapchat metrics adapter & TikTok/LinkedIn deep insights", () => {
  it.effect(
    "reads Snapchat post metrics (views, reach, shares) and account stats preserving null vs 0",
    () =>
      Effect.gen(function* () {
        const reader = yield* snapchatMetrics(snapSettings).pipe(Effect.provide(platformHttpStub));
        const snapCall = {
          socialAccountId,
          secret: {
            accessToken: "synthetic-snap-tok",
            refreshToken: null,
            account: { id: "11111111-1111-4111-8111-111111111111", server: null },
          },
          scopes: [],
        };

        const full = yield* reader.post({ ...snapCall, platformPostId: "snap_1" });
        assert.strictEqual(full._tag, "Counted");
        if (full._tag === "Counted") {
          assert.strictEqual(full.metrics.views, 12_500);
          assert.strictEqual(full.metrics.impressions, 12_500);
          assert.strictEqual(full.metrics.reach, 9_800);
          assert.strictEqual(full.metrics.shares, 240);
          assert.strictEqual(full.metrics.likes, 610);
          assert.strictEqual(full.metrics.comments, 45);
          assert.isNull(full.metrics.quotes);
          assert.isNull(full.metrics.saves);
        }

        const partial = yield* reader.post({ ...snapCall, platformPostId: "snap_partial" });
        assert.strictEqual(partial._tag, "Counted");
        if (partial._tag === "Counted") {
          assert.strictEqual(partial.metrics.views, 410);
          assert.strictEqual(partial.metrics.shares, 9);
          assert.isNull(partial.metrics.reach);
        }

        const missing = yield* reader.post({ ...snapCall, platformPostId: "snap_missing" });
        assert.strictEqual(missing._tag, "Missing");

        const account = yield* reader.socialAccount!(snapCall);
        assert.strictEqual(account.counters.followers, 14_200);
        assert.isNull(account.counters.following);
        assert.strictEqual(account.days.length, 2);
        assert.strictEqual(account.days[0]?.views, 5000);
        assert.strictEqual(account.days[0]?.reach, 3800);
        assert.isNull(account.days[1]?.reach);
      }),
  );

  it.effect(
    "decodes LinkedIn org insights, demographics, post reactions, and rejects personal profiles",
    () =>
      Effect.gen(function* () {
        const reader = yield* linkedinDeepInsights(liSettings).pipe(
          Effect.provide(platformHttpStub),
        );
        const orgCall = {
          socialAccountId,
          secret: {
            accessToken: "synthetic-li-tok",
            refreshToken: null,
            account: { id: "urn:li:organization:999", server: null },
          },
          scopes: ["rw_organization_admin"],
        };

        const insights = yield* reader.organizationInsights(orgCall, range);
        assert.strictEqual(insights.impressions, 4000);
        assert.strictEqual(insights.uniqueImpressions, 3100);
        assert.strictEqual(insights.clicks, 220);
        assert.strictEqual(insights.pageViews, 840);
        assert.strictEqual(insights.uniquePageViews, 610);

        const demo = yield* reader.followerDemographics(orgCall);
        assert.strictEqual(demo.seniority[0]?.total, 550);
        assert.strictEqual(demo.country[0]?.organic, 900);
        assert.strictEqual(demo.country[0]?.paid, 50);
        assert.strictEqual(demo.staffCountRange[0]?.urn, "SIZE_51_TO_200");

        const reactions = yield* reader.postReactions(orgCall, "urn:li:share:123456");
        assert.strictEqual(reactions.total, 126);
        assert.strictEqual(reactions.commentsCount, 14);
        assert.deepStrictEqual(reactions.reactions, {
          like: 80,
          celebrate: 22,
          love: 11,
          insightful: 7,
          support: 4,
          funny: 2,
        });

        const personalFailure = yield* Effect.flip(
          reader.organizationInsights(
            {
              ...orgCall,
              secret: { ...orgCall.secret, account: { id: "urn:li:person:abc", server: null } },
            },
            range,
          ),
        );
        assert.strictEqual(personalFailure._tag, "LiveAuthOrScope");
      }),
  );

  it.effect(
    "decodes TikTok account insights & Business demographics and guards missing Business scope",
    () =>
      Effect.gen(function* () {
        const reader = yield* tiktokDeepInsights(ttSettings).pipe(Effect.provide(platformHttpStub));
        const ttCall = {
          socialAccountId,
          secret: {
            accessToken: "synthetic-tt-tok",
            refreshToken: null,
            account: { id: "tt_acct_1", server: null },
          },
          scopes: ["user.info.stats", "video.list", "business.account.insights"],
        };

        const insights = yield* reader.accountInsights(ttCall, range);
        assert.strictEqual(insights.followers, 28_500);
        assert.strictEqual(insights.totalLikes, 420_000);
        assert.strictEqual(insights.rangeSummary.videosInRange, 1);
        assert.strictEqual(insights.rangeSummary.views, 15_000);

        const demo = yield* reader.demographics(ttCall);
        assert.strictEqual(demo.genders[0]?.gender, "Female");
        assert.strictEqual(demo.countries[0]?.code, "US");
        assert.strictEqual(demo.ages[0]?.age, "18-24");

        const noBusinessScope = yield* Effect.flip(
          reader.demographics({ ...ttCall, scopes: ["user.info.stats", "video.list"] }),
        );
        assert.strictEqual(noBusinessScope._tag, "LiveAuthOrScope");
      }),
  );

  it.live(
    "serves all 5 TikTok & LinkedIn live endpoints over HTTP and enforces scopes + analytics:read",
    () =>
      Effect.gen(function* () {
        const linkedin = yield* linkedinDeepInsights(liSettings).pipe(
          Effect.provide(platformHttpStub),
        );
        const tiktok = yield* tiktokDeepInsights(ttSettings).pipe(Effect.provide(platformHttpStub));
        const host = hostPeal(
          Domain.InMemory,
          MemoryStores,
          AuthLive(Memory(), { secret: inMemorySecret }),
          outsideInMemory(),
        );
        const overrideSocial = socialPlatformInsightsFromReaders({ linkedin, tiktok }).pipe(
          Layer.provide(Layer.mergeAll(host.clients, host.serving)),
        );
        const layer = servePeal({
          ...host,
          clients: Layer.merge(host.clients, overrideSocial),
        }).pipe(
          Layer.provideMerge(NodeHttpServer.layerTest),
          Layer.provideMerge(Layer.mergeAll(host.clients, host.jobs, overrideSocial, ports([]))),
          Layer.provide(
            ConfigProvider.layer(
              ConfigProvider.fromUnknown({ AUTH_REQUIRE_EMAIL_VERIFICATION: "false" }),
            ),
          ),
        );

        yield* Effect.gen(function* () {
          const ws = "ws-social-insights";
          const wsId = WorkspaceId.make(ws);
          const owner = yield* openWorkspace(ws);
          const auth = yield* keyOf(owner, ws, ["analytics:read"]);
          const noAnalyticsAuth = yield* keyOf(owner, ws, ["post:read"]);

          const socialAccounts = yield* SocialAccountsInternalApi.Client;
          const vault = yield* TokenVault;
          const connect = (
            accountId: SocialAccountId,
            platform: "tiktok" | "linkedin",
            nativeId: string,
            scopes: ReadonlyArray<string>,
          ) =>
            Effect.gen(function* () {
              const gen = yield* vault.save(
                accountId,
                platform,
                {
                  accessToken: `synthetic-${platform}-tok`,
                  refreshToken: null,
                  account: { id: nativeId, server: null },
                },
                "signIn",
              );
              yield* socialAccounts
                .ConnectAccount(
                  {
                    accountId,
                    claim: yield* claimOf(wsId, platform, nativeId),
                    workspaceId: wsId,
                    platform,
                    login: null,
                    platformAccountId: nativeId,
                    handle: `@synthetic-${platform}`,
                    displayName: `Synthetic ${platform}`,
                    avatarUrl: null,
                    scopes: [...scopes],
                    lifetime: { _tag: "Lasting" },
                    generation: Generation.make(gen),
                  },
                  { headers: Headers.fromInput(browser(owner, ws)), consistency: "strong" },
                )
                .pipe(Effect.orDie);
              yield* Effect.exit(socialAccounts.Access.get(accountId, { atLeast: [] })).pipe(
                Effect.repeat({
                  schedule: Schedule.spaced("20 millis"),
                  until: (exit) =>
                    Exit.isSuccess(exit) && exit.value !== null && exit.value._tag === "Connected",
                  times: 200,
                }),
              );
            });

          const ttBiz = SocialAccountId.make("acc-tt-biz");
          const ttDisplayOnly = SocialAccountId.make("acc-tt-display");
          const liOrg = SocialAccountId.make("acc-li-org");
          yield* connect(ttBiz, "tiktok", "tt_biz_1", [
            "user.info.stats",
            "video.list",
            "business.account.insights",
          ]);
          yield* connect(ttDisplayOnly, "tiktok", "tt_display_1", [
            "user.info.stats",
            "video.list",
          ]);
          yield* connect(liOrg, "linkedin", "urn:li:organization:999", ["rw_organization_admin"]);

          const getJson = (path: string, headers = auth) =>
            HttpClientRequest.get(path).pipe(
              HttpClientRequest.setHeaders(headers),
              HttpClient.execute,
              Effect.flatMap((res) =>
                Effect.map(res.text, (text) => ({
                  status: res.status,
                  body: JSON.parse(text) as any,
                })),
              ),
            );

          const forbidden = yield* getJson(
            `/api/v1/analytics/platforms/tiktok/${ttBiz}/insights`,
            noAnalyticsAuth,
          );
          assert.strictEqual(forbidden.status, 403);

          const r1 = yield* getJson(
            `/api/v1/analytics/platforms/tiktok/${ttBiz}/insights?from=2026-11-01&to=2026-11-10`,
          );
          assert.strictEqual(r1.status, 200);
          assert.strictEqual(r1.body.followers, 28_500);
          assert.strictEqual(r1.body.rangeSummary.views, 15_000);

          const r2 = yield* getJson(`/api/v1/analytics/platforms/tiktok/${ttBiz}/demographics`);
          assert.strictEqual(r2.status, 200);
          assert.strictEqual(r2.body.countries[0].code, "US");

          const r2Missing = yield* getJson(
            `/api/v1/analytics/platforms/tiktok/${ttDisplayOnly}/demographics`,
          );
          assert.strictEqual(r2Missing.status, 409);

          const r3 = yield* getJson(
            `/api/v1/analytics/platforms/linkedin/${liOrg}/insights?from=2026-11-01&to=2026-11-10`,
          );
          assert.strictEqual(r3.status, 200);
          assert.strictEqual(r3.body.impressions, 4000);
          assert.strictEqual(r3.body.pageViews, 840);

          const r4 = yield* getJson(`/api/v1/analytics/platforms/linkedin/${liOrg}/demographics`);
          assert.strictEqual(r4.status, 200);
          assert.strictEqual(r4.body.seniority[0].total, 550);

          const r5 = yield* getJson(
            `/api/v1/analytics/platforms/linkedin/${liOrg}/posts/${encodeURIComponent("urn:li:share:123456")}/reactions`,
          );
          assert.strictEqual(r5.status, 200);
          assert.strictEqual(r5.body.total, 126);
          assert.strictEqual(r5.body.reactions.celebrate, 22);
        }).pipe(Effect.provide(layer));
      }),
    30_000,
  );
});
