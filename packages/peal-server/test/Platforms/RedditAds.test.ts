import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import { PlatformHttp } from "../../src/Platforms/PlatformHttp.ts";
import { makeRedditAdsAdapter } from "../../src/Platforms/Reddit/RedditAdsNetwork.ts";

describe("Phase D6 — Reddit Ads network adapter & operator settings", () => {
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
