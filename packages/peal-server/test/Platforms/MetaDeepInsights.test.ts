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
import { liveInsightRequestsPerMinute } from "../../src/Analytics/LiveInsights.ts";
import { metaInsightsFromReader } from "../../src/Analytics/MetaInsights.ts";
import { AuthLive, inMemorySecret } from "../../src/Auth/Auth.ts";
import { servePeal } from "../../src/Http.ts";
import { outsideInMemory } from "../../src/Outside.ts";
import { hostPeal, MemoryStores } from "../../src/PealLive.ts";
import { metaDeepInsights } from "../../src/Platforms/Meta/MetaDeepInsights.ts";
import { PlatformHttp, type PlatformAnswer } from "../../src/Platforms/PlatformHttp.ts";
import { claimOf } from "../../src/SocialAccounts/Connect.ts";
import { TokenVault } from "../../src/SocialAccounts/TokenVault.ts";
import { browser, keyOf, openWorkspace } from "../accounts.ts";
import { ports } from "../support.ts";
import { hosts } from "./metaFake.ts";
import { app } from "./metaSupport.ts";
import { socialAccountId } from "./support.ts";

const okJson = (body: unknown): PlatformAnswer => ({
  status: 200,
  headers: { "content-type": "application/json" },
  body: new TextEncoder().encode(JSON.stringify(body)),
});

const metaHttpStub = Layer.succeed(PlatformHttp, {
  send: (request) => {
    const { pathname, searchParams } = request.url;
    const metric = searchParams.get("metric") ?? "";
    const breakdown = searchParams.get("breakdown") ?? "";

    // Instagram user node
    if (pathname.endsWith("/ig_1")) {
      return Effect.succeed(okJson({ followers_count: 1500, follows_count: 200, media_count: 45 }));
    }
    // Instagram insights
    if (pathname.endsWith("/ig_1/insights")) {
      if (metric.includes("online_followers")) {
        return Effect.succeed(
          okJson({
            data: [
              {
                name: "online_followers",
                values: [
                  {
                    end_time: "2026-11-11T08:00:00+0000",
                    value: { "0": 120, "9": 450, "18": 610 },
                  },
                ],
              },
            ],
          }),
        );
      }
      if (metric.includes("follower_demographics")) {
        if (breakdown.includes("age")) {
          return Effect.succeed(
            okJson({
              data: [
                {
                  name: "follower_demographics",
                  total_value: {
                    breakdowns: [
                      {
                        results: [
                          { dimension_values: ["25-34", "F"], value: 420 },
                          { dimension_values: ["25-34", "M"], value: 310 },
                        ],
                      },
                    ],
                  },
                },
              ],
            }),
          );
        }
        if (breakdown.includes("city")) {
          return Effect.succeed(
            okJson({
              data: [
                {
                  name: "follower_demographics",
                  total_value: {
                    breakdowns: [
                      { results: [{ dimension_values: ["Paris, France"], value: 250 }] },
                    ],
                  },
                },
              ],
            }),
          );
        }
        return Effect.succeed(
          okJson({
            data: [
              {
                name: "follower_demographics",
                total_value: {
                  breakdowns: [{ results: [{ dimension_values: ["FR"], value: 700 }] }],
                },
              },
            ],
          }),
        );
      }
      if (metric.includes("views")) {
        return Effect.succeed(
          okJson({
            data: [
              { name: "views", total_value: { value: 12000 } },
              { name: "accounts_engaged", total_value: { value: 900 } },
              { name: "total_interactions", total_value: { value: 1450 } },
              { name: "profile_views", total_value: { value: 320 } },
              { name: "likes", total_value: { value: 1100 } },
              { name: "comments", total_value: { value: 120 } },
              { name: "shares", total_value: { value: 80 } },
              { name: "saves", total_value: { value: 150 } },
            ],
          }),
        );
      }
      return Effect.succeed(
        okJson({
          data: [
            {
              name: "reach",
              values: [{ end_time: "2026-11-11T08:00:00+0000", value: 850 }],
            },
            {
              name: "follower_count",
              values: [{ end_time: "2026-11-11T08:00:00+0000", value: 14 }],
            },
          ],
        }),
      );
    }

    // Facebook page node
    if (pathname.endsWith("/page_1")) {
      return Effect.succeed(okJson({ followers_count: 5200, fan_count: 5000 }));
    }
    // Facebook page insights & demographics
    if (pathname.endsWith("/page_1/insights")) {
      if (metric.includes("page_fans_country")) {
        return Effect.succeed(
          okJson({
            data: [
              { name: "page_fans_country", values: [{ value: { US: 1800, FR: 1200 } }] },
              { name: "page_fans_city", values: [{ value: { "New York, NY": 500 } }] },
              {
                name: "page_fans_gender_age",
                values: [{ value: { "F.25-34": 900, "M.35-44": 600 } }],
              },
            ],
          }),
        );
      }
      return Effect.succeed(
        okJson({
          data: [
            {
              name: "page_impressions",
              values: [{ end_time: "2026-11-11T08:00:00+0000", value: 3400 }],
            },
            {
              name: "page_impressions_unique",
              values: [{ end_time: "2026-11-11T08:00:00+0000", value: 2100 }],
            },
            {
              name: "page_post_engagements",
              values: [{ end_time: "2026-11-11T08:00:00+0000", value: 420 }],
            },
            {
              name: "page_video_views",
              values: [{ end_time: "2026-11-11T08:00:00+0000", value: 980 }],
            },
          ],
        }),
      );
    }

    // Facebook post reactions breakdown
    if (pathname.endsWith("/page_1_post_1/insights")) {
      return Effect.succeed(
        okJson({
          data: [
            {
              name: "post_reactions_by_type_total",
              values: [
                {
                  value: { like: 100, love: 25, wow: 5, haha: 12, sorry: 2, anger: 1 },
                },
              ],
            },
          ],
        }),
      );
    }

    return Effect.succeed(okJson({ data: [] }));
  },
});

const range = {
  from: CalendarDay.make("2026-11-01"),
  to: CalendarDay.make("2026-11-10"),
};

describe("Meta deep insights & demographics (Instagram & Facebook)", () => {
  it.effect("decodes all 7 Meta deep-insight operations preserving null vs 0", () =>
    Effect.gen(function* () {
      const reader = yield* metaDeepInsights({ meta: app, hosts }).pipe(
        Effect.provide(metaHttpStub),
      );
      const igCall = {
        socialAccountId,
        secret: {
          accessToken: "synthetic-ig-token",
          refreshToken: null,
          account: { id: "ig_1", server: "instagramLogin" },
        },
        scopes: [],
      };
      const fbCall = {
        socialAccountId,
        secret: {
          accessToken: "synthetic-fb-token",
          refreshToken: null,
          account: { id: "page_1", server: null },
        },
        scopes: [],
      };

      const igInsights = yield* reader.instagramAccountInsights(igCall, range);
      assert.strictEqual(igInsights.followers, 1500);
      assert.strictEqual(igInsights.summary.views, 12000);
      assert.strictEqual(igInsights.summary.reach, 850);
      // website_clicks was not returned -> stays null (never 0)
      assert.isNull(igInsights.summary.websiteClicks);
      assert.strictEqual(igInsights.daily.length, 1);

      const igDemo = yield* reader.instagramDemographics(igCall, {
        metric: "follower_demographics",
        timeframe: "last_30_days",
      });
      assert.strictEqual(igDemo.ageGender[0]?.age, "25-34");
      assert.strictEqual(igDemo.ageGender[0]?.gender, "F");
      assert.strictEqual(igDemo.ageGender[0]?.count, 420);
      assert.strictEqual(igDemo.cities[0]?.name, "Paris, France");
      assert.strictEqual(igDemo.countries[0]?.code, "FR");

      const igFollowers = yield* reader.instagramFollowerHistory(igCall, range);
      assert.strictEqual(igFollowers.currentFollowers, 1500);
      assert.strictEqual(igFollowers.days[0]?.newFollowers, 14);

      const igOnline = yield* reader.instagramOnlineFollowers(igCall);
      assert.strictEqual(igOnline.hours.length, 3);
      assert.deepStrictEqual(igOnline.hours[2], { hour: 18, followers: 610 });

      const fbInsights = yield* reader.facebookPageInsights(fbCall, range);
      assert.strictEqual(fbInsights.followers, 5200);
      assert.strictEqual(fbInsights.fans, 5000);
      assert.strictEqual(fbInsights.summary.impressions, 3400);
      assert.strictEqual(fbInsights.summary.videoViews, 980);
      assert.isNull(fbInsights.summary.pageViews);

      const fbDemo = yield* reader.facebookPageDemographics(fbCall);
      assert.strictEqual(fbDemo.countries[0]?.code, "US");
      assert.strictEqual(fbDemo.ageGender[0]?.age, "25-34");
      assert.strictEqual(fbDemo.ageGender[0]?.gender, "F");

      const fbReactions = yield* reader.facebookPostReactions(fbCall, "page_1_post_1");
      assert.strictEqual(fbReactions.total, 145);
      assert.deepStrictEqual(fbReactions.reactions, {
        like: 100,
        love: 25,
        wow: 5,
        haha: 12,
        sad: 2,
        angry: 1,
      });
    }),
  );

  it.live(
    "enforces SocialAccountGate, platform matching, analytics:read, and per-account rate limits over HTTP",
    () =>
      Effect.gen(function* () {
        const reader = yield* metaDeepInsights({ meta: app, hosts }).pipe(
          Effect.provide(metaHttpStub),
        );
        const host = hostPeal(
          Domain.InMemory,
          MemoryStores,
          AuthLive(Memory(), { secret: inMemorySecret }),
          outsideInMemory(),
        );
        const overrideMeta = metaInsightsFromReader(reader).pipe(
          Layer.provide(Layer.mergeAll(host.clients, host.serving)),
        );
        const layer = servePeal({
          ...host,
          clients: Layer.merge(host.clients, overrideMeta),
        }).pipe(
          Layer.provideMerge(NodeHttpServer.layerTest),
          Layer.provideMerge(Layer.mergeAll(host.clients, host.jobs, overrideMeta, ports([]))),
          Layer.provide(
            ConfigProvider.layer(
              ConfigProvider.fromUnknown({ AUTH_REQUIRE_EMAIL_VERIFICATION: "false" }),
            ),
          ),
        );

        yield* Effect.gen(function* () {
          const ws = "ws-meta-live";
          const wsId = WorkspaceId.make(ws);
          const owner = yield* openWorkspace(ws);
          const auth = yield* keyOf(owner, ws, ["analytics:read"]);
          const noAnalyticsAuth = yield* keyOf(owner, ws, ["post:read"]);

          const socialAccounts = yield* SocialAccountsInternalApi.Client;
          const vault = yield* TokenVault;
          const connect = (
            accountId: SocialAccountId,
            platform: "instagram" | "facebook",
            nativeId: string,
          ) =>
            Effect.gen(function* () {
              const gen = yield* vault.save(
                accountId,
                platform,
                {
                  accessToken: `synthetic-${platform}-tok`,
                  refreshToken: null,
                  account: {
                    id: nativeId,
                    server: platform === "instagram" ? "instagramLogin" : null,
                  },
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

          const igAcc = SocialAccountId.make("acc-meta-ig");
          const fbAcc = SocialAccountId.make("acc-meta-fb");
          yield* connect(igAcc, "instagram", "ig_1");
          yield* connect(fbAcc, "facebook", "page_1");

          const getJson = (path: string, hdrs: Record<string, string>) =>
            HttpClientRequest.get(path).pipe(
              HttpClientRequest.setHeaders(hdrs),
              HttpClient.execute,
              Effect.flatMap((res) =>
                Effect.map(res.text, (text) => ({
                  status: res.status,
                  body: JSON.parse(text) as any,
                })),
              ),
            );

          // Permission check -> 403
          const forbidden = yield* getJson(
            `/api/v1/analytics/platforms/instagram/${igAcc}/insights?from=2026-11-01&to=2026-11-10`,
            noAnalyticsAuth,
          );
          assert.strictEqual(forbidden.status, 403);

          // Wrong platform -> 404
          const wrongPlatform = yield* getJson(
            `/api/v1/analytics/platforms/facebook/${igAcc}/insights?from=2026-11-01&to=2026-11-10`,
            auth,
          );
          assert.strictEqual(wrongPlatform.status, 404);

          // All 7 live Meta endpoints succeed
          const r1 = yield* getJson(
            `/api/v1/analytics/platforms/instagram/${igAcc}/insights?from=2026-11-01&to=2026-11-10`,
            auth,
          );
          assert.strictEqual(r1.status, 200);
          assert.strictEqual(r1.body.summary.views, 12000);

          const r2 = yield* getJson(
            `/api/v1/analytics/platforms/instagram/${igAcc}/demographics`,
            auth,
          );
          assert.strictEqual(r2.status, 200);
          assert.strictEqual(r2.body.countries[0].code, "FR");

          const r3 = yield* getJson(
            `/api/v1/analytics/platforms/instagram/${igAcc}/follower-history?from=2026-11-01&to=2026-11-10`,
            auth,
          );
          assert.strictEqual(r3.status, 200);
          assert.strictEqual(r3.body.currentFollowers, 1500);

          const r4 = yield* getJson(
            `/api/v1/analytics/platforms/instagram/${igAcc}/online-followers`,
            auth,
          );
          assert.strictEqual(r4.status, 200);
          assert.strictEqual(r4.body.hours.length, 3);

          const r5 = yield* getJson(
            `/api/v1/analytics/platforms/facebook/${fbAcc}/insights?from=2026-11-01&to=2026-11-10`,
            auth,
          );
          assert.strictEqual(r5.status, 200);
          assert.strictEqual(r5.body.summary.impressions, 3400);

          const r6 = yield* getJson(
            `/api/v1/analytics/platforms/facebook/${fbAcc}/demographics`,
            auth,
          );
          assert.strictEqual(r6.status, 200);
          assert.strictEqual(r6.body.countries[0].code, "US");

          const r7 = yield* getJson(
            `/api/v1/analytics/platforms/facebook/${fbAcc}/posts/page_1_post_1/reactions`,
            auth,
          );
          assert.strictEqual(r7.status, 200);
          assert.strictEqual(r7.body.total, 145);

          // Per-account rate limit: igAcc has used 5 of 10 calls (wrongPlatform + 4 IG routes); after 5 more, the 11th returns 429!
          for (let i = 0; i < liveInsightRequestsPerMinute - 5; i += 1) {
            const ok = yield* getJson(
              `/api/v1/analytics/platforms/instagram/${igAcc}/online-followers`,
              auth,
            );
            assert.strictEqual(ok.status, 200);
          }
          const limited = yield* getJson(
            `/api/v1/analytics/platforms/instagram/${igAcc}/online-followers`,
            auth,
          );
          assert.strictEqual(limited.status, 429);
          assert.strictEqual(limited.body.code, "rate_limited");
        }).pipe(Effect.provide(layer));
      }),
    30_000,
  );
});
