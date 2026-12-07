import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { PlatformHttp } from "../../src/Platforms/PlatformHttp.ts";
import { makeSnapchatAdsAdapter } from "../../src/Platforms/Snapchat/SnapchatAdsNetwork.ts";

describe("Phase D7 — Snapchat Ads network adapter & operator settings", () => {
  it.live(
    "builds Snapchat Marketing OAuth URL and exposes @distilled.cloud/snapchat ads + conversions surface",
    () =>
      Effect.sync(() => {
        const dummyHttp = PlatformHttp.of({ send: () => Effect.die("unused") });
        const adapter = makeSnapchatAdsAdapter(
          {
            client: {
              clientId: "snap-ads-client-id",
              clientSecret: Redacted.make("snap-ads-client-secret"),
            },
          },
          dummyHttp,
        );

        const url = new URL(
          adapter.signIn.authorizationUrl({
            redirectUri: "https://app.example.com/api/ads/callback/snapchat",
            state: "st-sc-1",
            codeChallenge: "ch-sc-1",
          }),
        );
        assert.strictEqual(url.origin, "https://accounts.snapchat.com");
        assert.strictEqual(url.searchParams.get("client_id"), "snap-ads-client-id");
        assert.strictEqual(url.searchParams.get("scope"), "snapchat-marketing-api");
        assert.strictEqual(adapter.network, "snapchat");
        assert.strictEqual(typeof adapter.management?.createCampaign, "function");
        assert.strictEqual(typeof adapter.management?.createAdSet, "function");
        assert.strictEqual(typeof adapter.management?.createAd, "function");
        assert.strictEqual(typeof adapter.management?.listCreatives, "function");
        assert.strictEqual(typeof adapter.management?.queryInsights, "function");
        assert.strictEqual(typeof adapter.management?.searchTargeting, "function");
        assert.strictEqual(typeof adapter.management?.addAudienceUsers, "function");
        assert.strictEqual(typeof adapter.management?.listTrackingTags, "function");
        assert.strictEqual(typeof adapter.management?.sendConversionEvents, "function");
      }),
  );
});
