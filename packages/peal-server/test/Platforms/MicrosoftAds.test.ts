import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Redacted from "effect/Redacted";
import { modesOf } from "peal-domain-ads/Mode";
import { Network, NetworkAccountId, networkOf, traits } from "peal-domain-ads/Network";
import { modesConfig } from "../../src/Ads/AdsSettings.ts";
import { networkCapabilities } from "../../src/Ads/NetworkCapabilities.ts";
import { makeMicrosoftAdsAdapter } from "../../src/Platforms/MicrosoftAds/MicrosoftAdsNetwork.ts";
import { PlatformHttp } from "../../src/Platforms/PlatformHttp.ts";

describe("Phase D8 — Microsoft Ads network adapter & 9-network capability matrix", () => {
  it.live("enables microsoft in modesConfig and covers all 9 networks in networkCapabilities", () =>
    Effect.gen(function* () {
      const readModes = (env: Record<string, string>) =>
        modesConfig.pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(env))));
      const enabled = yield* Effect.exit(
        readModes({ PEAL_ADS: "spend", PEAL_ADS_NETWORKS: "meta,microsoft" }),
      );
      assert.deepStrictEqual(enabled, Exit.succeed(modesOf({ meta: "spend", microsoft: "spend" })));
      assert.strictEqual(traits.microsoft.spends, true);
      assert.strictEqual(networkOf(NetworkAccountId.make("microsoft:180456789")), "microsoft");

      assert.strictEqual(Network.literals.length, 9);
      for (const net of Network.literals) {
        const caps = networkCapabilities[net];
        assert.strictEqual(caps.standaloneCreate, true);
        assert.strictEqual(caps.hierarchyCrud, true);
        assert.strictEqual(caps.customAudiences, true);
        assert.strictEqual(caps.conversionsApi, true);
      }
      assert.strictEqual(networkCapabilities.microsoft.keywords, true);
      assert.strictEqual(networkCapabilities.google.keywords, true);
      assert.strictEqual(networkCapabilities.linkedin.companyAudiences, true);
    }),
  );

  it.live(
    "builds Microsoft Identity OAuth URL and exposes Microsoft Advertising v13 management surface",
    () =>
      Effect.sync(() => {
        const dummyHttp = PlatformHttp.of({ send: () => Effect.die("unused") });
        const adapter = makeMicrosoftAdsAdapter(
          {
            client: {
              clientId: "ms-ads-client-id",
              clientSecret: Redacted.make("ms-ads-client-secret"),
            },
            developerToken: Redacted.make("ms-dev-token"),
          },
          dummyHttp,
        );

        const url = new URL(
          adapter.signIn.authorizationUrl({
            redirectUri: "https://app.example.com/api/ads/callback/microsoft",
            state: "st-ms-1",
            codeChallenge: "ch-ms-1",
          }),
        );
        assert.strictEqual(url.origin, "https://login.microsoftonline.com");
        assert.strictEqual(url.searchParams.get("client_id"), "ms-ads-client-id");
        assert.isTrue((url.searchParams.get("scope") ?? "").includes("msads.manage"));
        assert.strictEqual(adapter.network, "microsoft");
        assert.strictEqual(typeof adapter.management?.createCampaign, "function");
        assert.strictEqual(typeof adapter.management?.createAdSet, "function");
        assert.strictEqual(typeof adapter.management?.createAd, "function");
        assert.strictEqual(typeof adapter.management?.createReport, "function");
        assert.strictEqual(typeof adapter.management?.addAudienceUsers, "function");
        assert.strictEqual(typeof adapter.management?.listTrackingTags, "function");
        assert.strictEqual(typeof adapter.management?.sendConversionEvents, "function");
      }),
  );
});
