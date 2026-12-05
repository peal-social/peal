import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Redacted from "effect/Redacted";
import { modesOf } from "peal-domain-ads/Mode";
import { NetworkAccountId, networkOf, traits } from "peal-domain-ads/Network";
import { modesConfig } from "../../src/Ads/AdsSettings.ts";
import { PlatformHttp } from "../../src/Platforms/PlatformHttp.ts";
import { makeRedditAdsAdapter } from "../../src/Platforms/Reddit/RedditAdsNetwork.ts";

describe("Phase D6 — Reddit Ads network adapter & operator settings", () => {
  it.live("enables reddit in modesConfig when named in PEAL_ADS_NETWORKS", () =>
    Effect.gen(function* () {
      const readModes = (env: Record<string, string>) =>
        modesConfig.pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(env))));
      const enabled = yield* Effect.exit(
        readModes({ PEAL_ADS: "spend", PEAL_ADS_NETWORKS: "meta,reddit" }),
      );
      assert.deepStrictEqual(enabled, Exit.succeed(modesOf({ meta: "spend", reddit: "spend" })));
      assert.strictEqual(traits.reddit.spends, true);
      assert.strictEqual(networkOf(NetworkAccountId.make("reddit:a2_abc123")), "reddit");
    }),
  );

  it.live(
    "builds Reddit OAuth authorization URL with ads scopes and exposes @distilled.cloud/reddit-ads surface",
    () =>
      Effect.sync(() => {
        const dummyHttp = PlatformHttp.of({ send: () => Effect.die("unused") });
        const adapter = makeRedditAdsAdapter(
          {
            client: {
              clientId: "reddit-ads-client-id",
              clientSecret: Redacted.make("reddit-ads-client-secret"),
            },
          },
          dummyHttp,
        );

        const url = new URL(
          adapter.signIn.authorizationUrl({
            redirectUri: "https://app.example.com/api/ads/callback/reddit",
            state: "st-rd-1",
            codeChallenge: "ch-rd-1",
          }),
        );
        assert.strictEqual(url.origin, "https://www.reddit.com");
        assert.strictEqual(url.searchParams.get("client_id"), "reddit-ads-client-id");
        assert.isTrue((url.searchParams.get("scope") ?? "").includes("adsedit"));
        assert.strictEqual(adapter.network, "reddit");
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
