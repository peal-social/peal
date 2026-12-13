import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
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
        assert.isTrue(Predicate.isFunction(adapter.management?.createCampaign));
        assert.isTrue(Predicate.isFunction(adapter.management?.createAdSet));
        assert.isTrue(Predicate.isFunction(adapter.management?.createAd));
        assert.isTrue(Predicate.isFunction(adapter.management?.createReport));
        assert.isTrue(Predicate.isFunction(adapter.management?.addAudienceUsers));
        assert.isTrue(Predicate.isFunction(adapter.management?.listTrackingTags));
        assert.isTrue(Predicate.isFunction(adapter.management?.sendConversionEvents));
      }),
  );
});
