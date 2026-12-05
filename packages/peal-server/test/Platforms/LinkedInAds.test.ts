import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Redacted from "effect/Redacted";
import { modesOf } from "peal-domain-ads/Mode";
import { NetworkAccountId, networkOf, traits } from "peal-domain-ads/Network";
import { modesConfig } from "../../src/Ads/AdsSettings.ts";
import { linkedinAdsNetwork } from "../../src/Platforms/LinkedIn/LinkedInAdsNetwork.ts";
import { defaultLinkedInVersion } from "../../src/Platforms/LinkedIn/LinkedInSettings.ts";
import { PlatformHttp } from "../../src/Platforms/PlatformHttp.ts";

describe("Phase D2 — LinkedIn Ads network adapter & operator settings", () => {
  it.live("enables linkedin in modesConfig when named in PEAL_ADS_NETWORKS", () =>
    Effect.gen(function* () {
      const readModes = (env: Record<string, string>) =>
        modesConfig.pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(env))));
      const enabled = yield* Effect.exit(
        readModes({ PEAL_ADS: "spend", PEAL_ADS_NETWORKS: "meta,linkedin" }),
      );
      assert.deepStrictEqual(enabled, Exit.succeed(modesOf({ meta: "spend", linkedin: "spend" })));
      assert.strictEqual(traits.linkedin.spends, true);
      assert.strictEqual(networkOf(NetworkAccountId.make("linkedin:509876543")), "linkedin");
    }),
  );

  it.live(
    "builds OAuth authorization URL with rw_ads & r_ads_reporting scopes and exposes full management surface",
    () =>
      Effect.gen(function* () {
        const httpStub = PlatformHttp.of({
          execute: () => Effect.die("unused"),
        } as never);
        const client = {
          clientId: "synthetic-li-ads-client",
          clientSecret: Redacted.make("synthetic-li-ads-secret"),
        };
        const adapter = yield* linkedinAdsNetwork({
          client,
          linkedIn: {
            profiles: null,
            pages: client,
            api: new URL("https://api.linkedin.com"),
            authorization: new URL("https://www.linkedin.com/oauth/v2/authorization"),
            token: new URL("https://www.linkedin.com/oauth/v2/accessToken"),
            version: defaultLinkedInVersion,
            inbox: false,
            dailyCommentCalls: { app: 200, perMember: 40 },
            processingPoll: 5_000 as never,
            processingPolls: 120,
          },
        }).pipe(Effect.provideService(PlatformHttp, httpStub));

        const url = new URL(
          adapter.signIn!.authorizationUrl({
            state: "synthetic-state",
            codeChallenge: "synthetic-challenge",
            redirectUri: "https://app.peal.social/connect/ads/linkedin/callback",
          }),
        );
        assert.strictEqual(url.searchParams.get("client_id"), "synthetic-li-ads-client");
        assert.isTrue((url.searchParams.get("scope") ?? "").includes("rw_ads"));
        assert.isTrue((url.searchParams.get("scope") ?? "").includes("r_ads_reporting"));
        assert.isDefined(adapter.management?.createCampaign);
        assert.isDefined(adapter.management?.createAdSet);
        assert.isDefined(adapter.management?.createAd);
        assert.isDefined(adapter.management?.addAudienceUsers);
        assert.isDefined(adapter.management?.addAudienceCompanies);
        assert.isDefined(adapter.management?.createLeadForm);
        assert.isDefined(adapter.management?.sendConversionEvents);
      }),
  );
});
