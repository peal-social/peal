import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Redacted from "effect/Redacted";
import { modesOf } from "peal-domain-ads/Mode";
import { NetworkAccountId, networkOf, traits } from "peal-domain-ads/Network";
import { modesConfig } from "../../src/Ads/AdsSettings.ts";
import { makePinterestAdsAdapter } from "../../src/Platforms/Pinterest/PinterestAdsNetwork.ts";
import { PlatformHttp } from "../../src/Platforms/PlatformHttp.ts";

describe("Phase D4 — Pinterest Ads network adapter & operator settings", () => {
  it.live("enables pinterest in modesConfig when named in PEAL_ADS_NETWORKS", () =>
    Effect.gen(function* () {
      const readModes = (env: Record<string, string>) =>
        modesConfig.pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(env))));
      const enabled = yield* Effect.exit(
        readModes({ PEAL_ADS: "spend", PEAL_ADS_NETWORKS: "meta,pinterest" }),
      );
      assert.deepStrictEqual(enabled, Exit.succeed(modesOf({ meta: "spend", pinterest: "spend" })));
      assert.strictEqual(traits.pinterest.spends, true);
      assert.strictEqual(networkOf(NetworkAccountId.make("pinterest:549755885175")), "pinterest");
    }),
  );

  it.live(
    "builds Pinterest OAuth URL with ads scopes and exposes full Pinterest Ads v5 management surface",
    () =>
      Effect.sync(() => {
        const dummyHttp = PlatformHttp.of({ send: () => Effect.die("unused") });
        const client = {
          clientId: "pin-ads-app-id",
          clientSecret: Redacted.make("pin-ads-app-secret"),
        };
        const adapter = makePinterestAdsAdapter(
          {
            client,
            pinterest: {
              client,
              api: new URL("https://api.pinterest.com"),
              authorization: new URL("https://www.pinterest.com/oauth/"),
              processingPoll: Duration.seconds(5),
              processingPolls: 120,
            },
          },
          dummyHttp,
        );

        const url = new URL(
          adapter.signIn.authorizationUrl({
            redirectUri: "https://app.example.com/api/ads/callback/pinterest",
            state: "st-pin-1",
            codeChallenge: "ch-pin-1",
          }),
        );
        assert.strictEqual(url.origin, "https://www.pinterest.com");
        assert.strictEqual(url.searchParams.get("client_id"), "pin-ads-app-id");
        assert.isTrue((url.searchParams.get("scope") ?? "").includes("ads:write"));
        assert.strictEqual(adapter.network, "pinterest");
        assert.strictEqual(typeof adapter.management?.createCampaign, "function");
        assert.strictEqual(typeof adapter.management?.createAdSet, "function");
        assert.strictEqual(typeof adapter.management?.createAd, "function");
        assert.strictEqual(typeof adapter.management?.queryInsights, "function");
        assert.strictEqual(typeof adapter.management?.searchTargeting, "function");
        assert.strictEqual(typeof adapter.management?.addAudienceUsers, "function");
        assert.strictEqual(typeof adapter.management?.createLeadForm, "function");
        assert.strictEqual(typeof adapter.management?.listTrackingTags, "function");
        assert.strictEqual(typeof adapter.management?.sendConversionEvents, "function");
      }),
  );
});
