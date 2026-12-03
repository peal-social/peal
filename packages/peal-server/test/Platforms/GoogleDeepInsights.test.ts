import { Memory } from "@alchemy.run/better-auth/Memory";
import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Headers from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { Generation } from "peal-domain-social-accounts/Token/Generation";
import { googleInsightsFromReader } from "../../src/Analytics/GoogleInsights.ts";
import { AuthLive, inMemorySecret } from "../../src/Auth/Auth.ts";
import { servePeal } from "../../src/Http.ts";
import { outsideInMemory } from "../../src/Outside.ts";
import { hostPeal, MemoryStores } from "../../src/PealLive.ts";
import { googleDeepInsights } from "../../src/Platforms/Google/GoogleDeepInsights.ts";
import { PlatformHttp, type PlatformAnswer } from "../../src/Platforms/PlatformHttp.ts";
import { claimOf } from "../../src/SocialAccounts/Connect.ts";
import { TokenVault } from "../../src/SocialAccounts/TokenVault.ts";
import { browser, keyOf, openWorkspace } from "../accounts.ts";
import { ports } from "../support.ts";
import { socialAccountId } from "./support.ts";

const okJson = (body: unknown): PlatformAnswer => ({
  status: 200,
  headers: { "content-type": "application/json" },
  body: new TextEncoder().encode(JSON.stringify(body)),
});

const googleHttpStub = Layer.succeed(PlatformHttp, {
  send: (request) => {
    const { pathname, searchParams } = request.url;
    const dimensions = searchParams.get("dimensions") ?? "";

    // YouTube Analytics v2 reports
    if (pathname.includes("/v2/reports")) {
      if (dimensions === "day") {
        return Effect.succeed(
          okJson({
            columnHeaders: [
              { name: "day" },
              { name: "views" },
              { name: "estimatedMinutesWatched" },
              { name: "likes" },
              { name: "comments" },
              { name: "shares" },
              { name: "subscribersGained" },
              { name: "subscribersLost" },
            ],
            rows: [
              ["2026-11-01", 1200, 4500, 90, 12, 8, 15, 2],
              ["2026-11-02", 1500, 5200, 110, 18, 10, 20, 3],
            ],
          }),
        );
      }
      if (dimensions === "elapsedVideoTimeRatio") {
        return Effect.succeed(
          okJson({
            columnHeaders: [
              { name: "elapsedVideoTimeRatio" },
              { name: "audienceWatchRatio" },
              { name: "relativeRetentionPerformance" },
            ],
            rows: [
              [0.01, 1.0, 0.72],
              [0.5, 0.64, 0.58],
              [1.0, 0.38, 0.51],
            ],
          }),
        );
      }
      if (dimensions === "ageGroup,gender") {
        return Effect.succeed(
          okJson({
            columnHeaders: [{ name: "ageGroup" }, { name: "gender" }, { name: "viewerPercentage" }],
            rows: [
              ["age25-34", "male", 42.5],
              ["age25-34", "female", 31.2],
            ],
          }),
        );
      }
      if (dimensions === "country") {
        return Effect.succeed(
          okJson({
            columnHeaders: [
              { name: "country" },
              { name: "views" },
              { name: "estimatedMinutesWatched" },
            ],
            rows: [
              ["US", 1800, 6200],
              ["FR", 900, 3500],
            ],
          }),
        );
      }
      return Effect.succeed(
        okJson({
          columnHeaders: [
            { name: "views" },
            { name: "estimatedMinutesWatched" },
            { name: "averageViewDuration" },
            { name: "averageViewPercentage" },
            { name: "likes" },
            { name: "dislikes" },
            { name: "comments" },
            { name: "shares" },
            { name: "subscribersGained" },
            { name: "subscribersLost" },
          ],
          rows: [[2700, 9700, 215.5, 54.2, 200, 4, 30, 18, 35, 5]],
        }),
      );
    }

    // Google Business Profile Performance API
    if (pathname.includes("fetchMultiDailyMetricsTimeSeries")) {
      return Effect.succeed(
        okJson({
          multiDailyMetricTimeSeries: [
            {
              dailyMetricTimeSeries: [
                {
                  dailyMetric: "BUSINESS_IMPRESSIONS_DESKTOP_SEARCH",
                  timeSeries: {
                    datedValues: [{ date: { year: 2026, month: 11, day: 1 }, value: "300" }],
                  },
                },
                {
                  dailyMetric: "BUSINESS_IMPRESSIONS_MOBILE_MAPS",
                  timeSeries: {
                    datedValues: [{ date: { year: 2026, month: 11, day: 1 }, value: "450" }],
                  },
                },
                {
                  dailyMetric: "WEBSITE_CLICKS",
                  timeSeries: {
                    datedValues: [{ date: { year: 2026, month: 11, day: 1 }, value: "42" }],
                  },
                },
                {
                  dailyMetric: "BUSINESS_DIRECTION_REQUESTS",
                  timeSeries: {
                    datedValues: [{ date: { year: 2026, month: 11, day: 1 }, value: "19" }],
                  },
                },
              ],
            },
          ],
        }),
      );
    }

    if (pathname.includes("searchkeywords/impressions/monthly")) {
      return Effect.succeed(
        okJson({
          searchKeywordsCounts: [
            { searchKeyword: "specialty coffee", insightsValue: { value: "180" } },
            { searchKeyword: "espresso bar", insightsValue: { threshold: "15" } },
          ],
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

describe("Google deep insights & demographics (YouTube & Google Business Profile)", () => {
  it.effect(
    "decodes all 6 YouTube and Google Business Profile operations preserving null vs 0",
    () =>
      Effect.gen(function* () {
        const reader = yield* googleDeepInsights.pipe(Effect.provide(googleHttpStub));
        const ytCall = {
          socialAccountId,
          secret: {
            accessToken: "synthetic-yt-tok",
            refreshToken: null,
            account: { id: "UC_123", server: null },
          },
          scopes: [],
        };
        const gbpCall = {
          socialAccountId,
          secret: {
            accessToken: "synthetic-gbp-tok",
            refreshToken: null,
            account: { id: "accounts/123/locations/456", server: null },
          },
          scopes: [],
        };

        const ch = yield* reader.youtubeChannelInsights(ytCall, range);
        assert.strictEqual(ch.views, 2700);
        assert.strictEqual(ch.estimatedMinutesWatched, 9700);
        assert.strictEqual(ch.netSubscribers, 30);

        const daily = yield* reader.youtubeDailyViews(ytCall, range);
        assert.strictEqual(daily.length, 2);
        assert.strictEqual(daily[0]?.views, 1200);

        const retention = yield* reader.youtubeVideoRetention(ytCall, {
          videoId: "vid_1",
          range,
        });
        assert.strictEqual(retention.length, 3);
        assert.strictEqual(retention[1]?.audienceWatchRatio, 0.64);

        const demo = yield* reader.youtubeDemographics(ytCall, range);
        assert.strictEqual(demo.ageGender[0]?.ageGroup, "age25-34");
        assert.strictEqual(demo.countries[0]?.code, "US");

        const perf = yield* reader.googleBusinessPerformance(gbpCall, range);
        assert.strictEqual(perf.summary.totalImpressions, 750);
        assert.strictEqual(perf.summary.websiteClicks, 42);
        assert.strictEqual(perf.summary.directionRequests, 19);
        assert.isNull(perf.summary.callClicks);

        const keywords = yield* reader.googleBusinessSearchKeywords(gbpCall, { range, limit: 25 });
        assert.strictEqual(keywords.length, 2);
        assert.deepStrictEqual(keywords[0], {
          keyword: "specialty coffee",
          impressions: 180,
          threshold: null,
        });
        assert.deepStrictEqual(keywords[1], {
          keyword: "espresso bar",
          impressions: null,
          threshold: 15,
        });
      }),
  );

  it.live(
    "serves all 6 Google deep-insight endpoints through HTTP with SocialAccountGate",
    () =>
      Effect.gen(function* () {
        const reader = yield* googleDeepInsights.pipe(Effect.provide(googleHttpStub));
        const host = hostPeal(
          Domain.InMemory,
          MemoryStores,
          AuthLive(Memory(), { secret: inMemorySecret }),
          outsideInMemory(),
        );
        const overrideGoogle = googleInsightsFromReader(reader).pipe(
          Layer.provide(Layer.mergeAll(host.clients, host.serving)),
        );
        const layer = servePeal({
          ...host,
          clients: Layer.merge(host.clients, overrideGoogle),
        }).pipe(
          Layer.provideMerge(NodeHttpServer.layerTest),
          Layer.provideMerge(Layer.mergeAll(host.clients, host.jobs, overrideGoogle, ports([]))),
          Layer.provide(
            ConfigProvider.layer(
              ConfigProvider.fromUnknown({ AUTH_REQUIRE_EMAIL_VERIFICATION: "false" }),
            ),
          ),
        );

        yield* Effect.gen(function* () {
          const ws = "ws-google-live";
          const wsId = WorkspaceId.make(ws);
          const owner = yield* openWorkspace(ws);
          const auth = yield* keyOf(owner, ws, ["analytics:read"]);

          const socialAccounts = yield* SocialAccountsInternalApi.Client;
          const vault = yield* TokenVault;
          const connect = (
            accountId: SocialAccountId,
            platform: "youtube" | "googleBusiness",
            nativeId: string,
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
                    claim: claimOf(wsId, platform, nativeId),
                    workspaceId: wsId,
                    platform,
                    login: null,
                    platformAccountId: nativeId,
                    handle: `@synthetic-${platform}`,
                    displayName: `Synthetic ${platform}`,
                    avatarUrl: null,
                    scopes: [],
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

          const ytAcc = SocialAccountId.make("acc-google-yt");
          const gbpAcc = SocialAccountId.make("acc-google-gbp");
          yield* connect(ytAcc, "youtube", "UC_123");
          yield* connect(gbpAcc, "googleBusiness", "accounts/123/locations/456");

          const getJson = (path: string) =>
            HttpClientRequest.get(path).pipe(
              HttpClientRequest.setHeaders(auth),
              HttpClient.execute,
              Effect.flatMap((res) =>
                Effect.map(res.text, (text) => ({
                  status: res.status,
                  body: JSON.parse(text) as any,
                })),
              ),
            );

          const r1 = yield* getJson(
            `/api/v1/analytics/platforms/youtube/${ytAcc}/insights?from=2026-11-01&to=2026-11-10`,
          );
          assert.strictEqual(r1.status, 200);
          assert.strictEqual(r1.body.views, 2700);

          const r2 = yield* getJson(
            `/api/v1/analytics/platforms/youtube/${ytAcc}/daily-views?from=2026-11-01&to=2026-11-10`,
          );
          assert.strictEqual(r2.status, 200);
          assert.strictEqual(r2.body.days.length, 2);

          const r3 = yield* getJson(
            `/api/v1/analytics/platforms/youtube/${ytAcc}/videos/vid_1/retention?from=2026-11-01&to=2026-11-10`,
          );
          assert.strictEqual(r3.status, 200);
          assert.strictEqual(r3.body.points.length, 3);

          const r4 = yield* getJson(
            `/api/v1/analytics/platforms/youtube/${ytAcc}/demographics?from=2026-11-01&to=2026-11-10`,
          );
          assert.strictEqual(r4.status, 200);
          assert.strictEqual(r4.body.countries[0].code, "US");

          const r5 = yield* getJson(
            `/api/v1/analytics/platforms/google-business/${gbpAcc}/performance?from=2026-11-01&to=2026-11-10`,
          );
          assert.strictEqual(r5.status, 200);
          assert.strictEqual(r5.body.summary.totalImpressions, 750);

          const r6 = yield* getJson(
            `/api/v1/analytics/platforms/google-business/${gbpAcc}/search-keywords?from=2026-11-01&to=2026-11-10`,
          );
          assert.strictEqual(r6.status, 200);
          assert.strictEqual(r6.body.keywords.length, 2);
        }).pipe(Effect.provide(layer));
      }),
    30_000,
  );
});
