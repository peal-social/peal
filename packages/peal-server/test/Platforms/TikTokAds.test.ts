import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as TestClock from "effect/testing/TestClock";
import { NetworkAccountId } from "peal-domain-ads/Network";
import { PlatformHttp } from "../../src/Platforms/PlatformHttp.ts";
import { makeTikTokAdsAdapter } from "../../src/Platforms/TikTok/TikTokAdsNetwork.ts";

describe("Phase D3 — TikTok Ads network adapter & operator settings", () => {
  it.live(
    "builds TikTok Business OAuth URL and exposes Spark Ads, targeting, DMP audiences, and Events API",
    () =>
      Effect.sync(() => {
        const dummyHttp = PlatformHttp.of({ send: () => Effect.die("unused") });
        const adapter = makeTikTokAdsAdapter(
          { appId: "tt-app-id", appSecret: Redacted.make("tt-app-secret") },
          dummyHttp,
        );

        const url = new URL(
          adapter.signIn.authorizationUrl({
            redirectUri: "https://app.example.com/api/ads/callback/tiktok",
            state: "st-tt-1",
            codeChallenge: "ch-tt-1",
          }),
        );
        assert.strictEqual(url.origin, "https://business-api.tiktok.com");
        assert.strictEqual(url.searchParams.get("app_id"), "tt-app-id");
        assert.strictEqual(url.searchParams.get("state"), "st-tt-1");
        assert.strictEqual(adapter.network, "tiktok");
        assert.isTrue(Predicate.isFunction(adapter.create));
        assert.isTrue(Predicate.isFunction(adapter.management?.createCampaign));
        assert.isTrue(Predicate.isFunction(adapter.management?.createAdSet));
        assert.isTrue(Predicate.isFunction(adapter.management?.createAd));
        assert.isTrue(Predicate.isFunction(adapter.management?.queryInsights));
        assert.isTrue(Predicate.isFunction(adapter.management?.searchTargeting));
        assert.isTrue(Predicate.isFunction(adapter.management?.addAudienceUsers));
        assert.isTrue(Predicate.isFunction(adapter.management?.listTrackingTags));
        assert.isTrue(Predicate.isFunction(adapter.management?.sendConversionEvents));
      }),
  );

  it.effect("uses Effect Clock for getTrackingTagStats 7-day window", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.UTC(2026, 6, 15, 12, 0, 0));
      let capturedUrl = "";
      const http = PlatformHttp.of({
        send: (req) => {
          capturedUrl = req.url.href;
          return Effect.succeed({
            status: 200,
            headers: { "content-type": "application/json" },
            body: new TextEncoder().encode(
              JSON.stringify({ code: 0, message: "OK", data: { list: [] } }),
            ),
            truncated: false,
          });
        },
      });
      const adapter = makeTikTokAdsAdapter(
        { appId: "tt-app-id", appSecret: Redacted.make("tt-app-secret") },
        http,
      );

      yield* adapter.management!.getTrackingTagStats!({
        networkAccountId: NetworkAccountId.make("tiktok:12345"),
        token: Redacted.make("synthetic-token"),
        tagId: "pixel-1",
      });

      const parsed = new URL(capturedUrl);
      assert.strictEqual(
        parsed.searchParams.get("date_range"),
        JSON.stringify({ start_date: "2026-07-08", end_date: "2026-07-15" }),
      );
    }),
  );
});
