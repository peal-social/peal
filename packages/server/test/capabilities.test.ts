import { describe, expect, it } from "bun:test";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { makeTestServerConfig } from "../src/config/ServerConfig.ts";
import { buildCapabilitiesFromConfig } from "../src/telemetry/PostHogService.ts";

describe("Capabilities & PostHog self-host fail-open / Cloud fail-closed", () => {
  it("fails open in self-hosted mode while keeping X Ads disabled by default", () => {
    const caps = buildCapabilitiesFromConfig(
      makeTestServerConfig({
        billingEnabled: false,
        linkedinApiVersion: "202611",
        posthogPublicKey: Option.none(),
        xAdsEnabled: false,
      }),
    );

    expect(caps.mode).toBe("self_hosted");
    expect(caps.posthogConfigured).toBe(false);
    expect(caps.selfHostFailOpenApplied).toBe(true);
    expect(caps.social.bluesky.flagState).toBe("ga_cloud");
    expect(caps.social.instagram.flagState).toBe("ga_cloud");
    expect(caps.social.x.flagState).toBe("ga_cloud");
    expect(caps.social.linkedin.apiVersion).toBe("202611");
    expect(caps.social.youtube.requiresHumanApprovalOnApiPublish).toBe(true);
    expect(caps.ads.meta.flagState).toBe("ga_cloud");
    expect(caps.ads.google.developerTokenRequired).toBe(false);
    expect(caps.ads.tiktok.flagState).toBe("ga_cloud");
    expect(caps.ads.x.flagState).toBe("disabled");
  });

  it("enables BYO X Ads when X_ADS_ENABLED=true and consumer credentials are set, and disables when keys are unset", () => {
    const missingKeys = buildCapabilitiesFromConfig(
      makeTestServerConfig({
        billingEnabled: false,
        xAdsEnabled: true,
      }),
    );
    expect(missingKeys.ads.x.flagState).toBe("disabled");
    expect(missingKeys.ads.x.reason).toContain("X_ADS_CONSUMER_KEY");

    const caps = buildCapabilitiesFromConfig(
      makeTestServerConfig({
        billingEnabled: false,
        xAdsConsumerKey: Option.some("x_ads_key"),
        xAdsConsumerSecret: Option.some(Redacted.make("x_ads_secret")),
        xAdsEnabled: true,
      }),
    );

    expect(caps.ads.x.flagState).toBe("byo_only");
    expect(caps.ads.x.reason).toBeUndefined();
  });

  it("fails closed to Day-1 Cloud defaults and respects PostHog flag overrides", async () => {
    const cloudConfig = makeTestServerConfig({
      billingEnabled: true,
      posthogPublicKey: Option.some("phc_test_cloud"),
      xAdsEnabled: false,
    });

    const fallback = await Effect.runPromise(
      Effect.sync(() => buildCapabilitiesFromConfig(cloudConfig)),
    );
    expect(fallback.mode).toBe("cloud");
    expect(fallback.posthogConfigured).toBe(true);
    expect(fallback.selfHostFailOpenApplied).toBe(false);
    expect(fallback.social.bluesky.flagState).toBe("ga_cloud");
    expect(fallback.social.x.flagState).toBe("byo_only");
    expect(fallback.social.instagram.flagState).toBe("beta_testers");
    expect(fallback.ads.meta.flagState).toBe("beta_testers");
    expect(fallback.ads.x.flagState).toBe("disabled");

    const overridden = buildCapabilitiesFromConfig(cloudConfig, {
      ads_meta: "ga_cloud",
      ads_x: "ga_cloud",
      social_instagram: "ga_cloud",
    });
    expect(overridden.social.instagram.flagState).toBe("ga_cloud");
    expect(overridden.ads.meta.flagState).toBe("ga_cloud");
    // X_ADS_ENABLED=false always dominates PostHog flags
    expect(overridden.ads.x.flagState).toBe("disabled");
  });
});
