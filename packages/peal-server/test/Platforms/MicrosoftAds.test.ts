import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { makeMicrosoftAdsAdapter } from "../../src/Platforms/MicrosoftAds/MicrosoftAdsNetwork.ts";
import { PlatformHttp } from "../../src/Platforms/PlatformHttp.ts";

describe("Phase D8 — Microsoft Ads network adapter & 9-network capability matrix", () => {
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
