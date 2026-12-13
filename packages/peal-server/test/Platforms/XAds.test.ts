import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import { PlatformHttp } from "../../src/Platforms/PlatformHttp.ts";
import { makeXAdsAdapter } from "../../src/Platforms/X/XAdsNetwork.ts";

describe("Phase D5 — X Ads network adapter & operator settings", () => {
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
});
