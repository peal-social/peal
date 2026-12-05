import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Redacted from "effect/Redacted";
import { modesOf } from "peal-domain-ads/Mode";
import { NetworkAccountId, networkOf, traits } from "peal-domain-ads/Network";
import { modesConfig } from "../../src/Ads/AdsSettings.ts";
import { PlatformHttp } from "../../src/Platforms/PlatformHttp.ts";
import { makeXAdsAdapter } from "../../src/Platforms/X/XAdsNetwork.ts";

describe("Phase D5 — X Ads network adapter & operator settings", () => {
  it.live("enables x in modesConfig when named in PEAL_ADS_NETWORKS", () =>
    Effect.gen(function* () {
      const readModes = (env: Record<string, string>) =>
        modesConfig.pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(env))));
      const enabled = yield* Effect.exit(
        readModes({ PEAL_ADS: "spend", PEAL_ADS_NETWORKS: "meta,x" }),
      );
      assert.deepStrictEqual(enabled, Exit.succeed(modesOf({ meta: "spend", x: "spend" })));
      assert.strictEqual(traits.x.spends, true);
      assert.strictEqual(networkOf(NetworkAccountId.make("x:18ce54d4x5t")), "x");
    }),
  );

  it.live(
    "builds X OAuth 2.0 PKCE authorization URL and exposes X Ads v12 management surface",
    () =>
      Effect.sync(() => {
        const dummyHttp = PlatformHttp.of({ send: () => Effect.die("unused") });
        const adapter = makeXAdsAdapter(
          {
            client: {
              clientId: "x-ads-client-id",
              clientSecret: Redacted.make("x-ads-client-secret"),
            },
          },
          dummyHttp,
        );

        const url = new URL(
          adapter.signIn.authorizationUrl({
            redirectUri: "https://app.example.com/api/ads/callback/x",
            state: "st-x-1",
            codeChallenge: "ch-x-1",
          }),
        );
        assert.strictEqual(url.origin, "https://x.com");
        assert.strictEqual(url.searchParams.get("client_id"), "x-ads-client-id");
        assert.strictEqual(url.searchParams.get("code_challenge"), "ch-x-1");
        assert.strictEqual(adapter.network, "x");
        assert.strictEqual(typeof adapter.management?.createCampaign, "function");
        assert.strictEqual(typeof adapter.management?.createAdSet, "function");
        assert.strictEqual(typeof adapter.management?.createAd, "function");
        assert.strictEqual(typeof adapter.management?.queryInsights, "function");
        assert.strictEqual(typeof adapter.management?.searchTargeting, "function");
        assert.strictEqual(typeof adapter.management?.addAudienceUsers, "function");
        assert.strictEqual(typeof adapter.management?.listTrackingTags, "function");
        assert.strictEqual(typeof adapter.management?.sendConversionEvents, "function");
      }),
  );
});
