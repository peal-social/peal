import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Redacted from "effect/Redacted";
import { modesOf } from "peal-domain-ads/Mode";
import { NetworkAccountId, networkOf, traits } from "peal-domain-ads/Network";
import { modesConfig } from "../../src/Ads/AdsSettings.ts";
import { PlatformHttp } from "../../src/Platforms/PlatformHttp.ts";
import { makeSnapchatAdsAdapter } from "../../src/Platforms/Snapchat/SnapchatAdsNetwork.ts";

describe("Phase D7 — Snapchat Ads network adapter & operator settings", () => {
  it.live("enables snapchat in modesConfig when named in PEAL_ADS_NETWORKS", () =>
    Effect.gen(function* () {
      const readModes = (env: Record<string, string>) =>
        modesConfig.pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(env))));
      const enabled = yield* Effect.exit(
        readModes({ PEAL_ADS: "spend", PEAL_ADS_NETWORKS: "meta,snapchat" }),
      );
      assert.deepStrictEqual(enabled, Exit.succeed(modesOf({ meta: "spend", snapchat: "spend" })));
      assert.strictEqual(traits.snapchat.spends, true);
      assert.strictEqual(networkOf(NetworkAccountId.make("snapchat:acc-123")), "snapchat");
    }),
  );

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
