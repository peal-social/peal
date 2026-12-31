import { describe, expect, it } from "bun:test";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { makeTestServerConfig } from "../src/config/ServerConfig.ts";
import { buildCapabilitiesFromConfig } from "../src/telemetry/PostHogService.ts";

const configuredPlatformOverrides = () => ({
  googleAdsClientId: Option.some("google_ads_client"),
  googleAdsClientSecret: Option.some(Redacted.make("google_ads_secret")),
  linkedinClientId: Option.some("linkedin_client"),
  linkedinClientSecret: Option.some(Redacted.make("linkedin_secret")),
  metaAppId: Option.some("meta_app"),
  metaAppSecret: Option.some(Redacted.make("meta_secret")),
  threadsAppId: Option.some("threads_app"),
  threadsAppSecret: Option.some(Redacted.make("threads_secret")),
  tiktokAdsAppId: Option.some("tiktok_ads_app"),
  tiktokAdsAppSecret: Option.some(Redacted.make("tiktok_ads_secret")),
  tiktokClientKey: Option.some("tiktok_key"),
  tiktokClientSecret: Option.some(Redacted.make("tiktok_secret")),
  xClientId: Option.some("x_client"),
  xClientSecret: Option.some(Redacted.make("x_secret")),
  youtubeClientId: Option.some("youtube_client"),
  youtubeClientSecret: Option.some(Redacted.make("youtube_secret")),
});

describe("Capabilities & PostHog self-host fail-open / Cloud fail-closed", () => {
  it("reports unconfigured platforms honestly as disabled instead of ga_cloud", () => {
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

    // Bluesky works via App Password with zero server env; X supports workspace BYO apps.
    expect(caps.social.bluesky.configured).toBe(true);
    expect(caps.social.bluesky.flagState).toBe("ga_cloud");
    expect(caps.social.bluesky.credentialsModesSupported).toEqual(["app_password"]);

    expect(caps.social.x.configured).toBe(false);
    expect(caps.social.x.flagState).toBe("byo_only");
    expect(caps.social.x.credentialsModesSupported).toEqual(["byo_credentials"]);

    // Unconfigured OAuth social platforms must never claim ga_cloud.
    expect(caps.social.linkedin.configured).toBe(false);
    expect(caps.social.linkedin.flagState).toBe("disabled");
    expect(caps.social.linkedin.apiVersion).toBe("202611");
    expect(caps.social.linkedin.credentialsModesSupported).toEqual(["managed_oauth"]);

    expect(caps.social.instagram.configured).toBe(false);
    expect(caps.social.instagram.flagState).toBe("disabled");
    expect(caps.social.instagram.credentialsModesSupported).toEqual(["managed_oauth"]);

    expect(caps.social.facebook.configured).toBe(false);
    expect(caps.social.facebook.flagState).toBe("disabled");
    expect(caps.social.facebook.credentialsModesSupported).toEqual(["managed_oauth"]);

    expect(caps.social.threads.configured).toBe(false);
    expect(caps.social.threads.flagState).toBe("disabled");
    expect(caps.social.threads.credentialsModesSupported).toEqual(["managed_oauth"]);

    expect(caps.social.tiktok.configured).toBe(false);
    expect(caps.social.tiktok.flagState).toBe("disabled");
    expect(caps.social.tiktok.credentialsModesSupported).toEqual(["managed_oauth"]);
    expect(caps.social.tiktok.requiresHumanApprovalOnApiPublish).toBe(true);
    expect(caps.social.tiktok.draftInboxAllowsApiPublish).toBe(true);

    expect(caps.social.youtube.configured).toBe(false);
    expect(caps.social.youtube.flagState).toBe("disabled");
    expect(caps.social.youtube.credentialsModesSupported).toEqual(["managed_oauth"]);
    expect(caps.social.youtube.requiresHumanApprovalOnApiPublish).toBe(true);

    // Unconfigured ad networks must report configured: false, nativeDryRun: false, and disabled.
    expect(caps.ads.google.configured).toBe(false);
    expect(caps.ads.google.developerTokenRequired).toBe(false);
    expect(caps.ads.google.nativeDryRun).toBe(false);
    expect(caps.ads.google.flagState).toBe("disabled");

    expect(caps.ads.meta.configured).toBe(false);
    expect(caps.ads.meta.nativeDryRun).toBe(false);
    expect(caps.ads.meta.flagState).toBe("disabled");

    expect(caps.ads.tiktok.configured).toBe(false);
    expect(caps.ads.tiktok.nativeDryRun).toBe(false);
    expect(caps.ads.tiktok.flagState).toBe("disabled");

    expect(caps.ads.x.configured).toBe(false);
    expect(caps.ads.x.nativeDryRun).toBe(false);
    expect(caps.ads.x.flagState).toBe("disabled");
  });

  it("fails open in self-hosted mode for configured platforms without requiring GOOGLE_ADS_DEVELOPER_TOKEN", () => {
    const caps = buildCapabilitiesFromConfig(
      makeTestServerConfig({
        ...configuredPlatformOverrides(),
        billingEnabled: false,
        blueskyOAuthClientId: Option.some("https://api.peal.example/oauth/bluesky-client.json"),
        googleAdsDeveloperToken: Option.none(),
        linkedinApiVersion: "202611",
        posthogPublicKey: Option.none(),
        xAdsEnabled: false,
      }),
    );

    expect(caps.mode).toBe("self_hosted");
    expect(caps.social.bluesky.credentialsModesSupported).toEqual([
      "managed_oauth",
      "app_password",
    ]);
    expect(caps.social.instagram.configured).toBe(true);
    expect(caps.social.instagram.flagState).toBe("ga_cloud");
    expect(caps.social.instagram.credentialsModesSupported).toEqual(["managed_oauth"]);
    expect(caps.social.x.configured).toBe(true);
    expect(caps.social.x.flagState).toBe("ga_cloud");
    expect(caps.social.x.credentialsModesSupported).toEqual(["managed_oauth", "byo_credentials"]);
    expect(caps.social.tiktok.configured).toBe(true);
    expect(caps.social.tiktok.flagState).toBe("ga_cloud");
    expect(caps.social.tiktok.requiresHumanApprovalOnApiPublish).toBe(true);
    expect(caps.social.youtube.configured).toBe(true);
    expect(caps.social.youtube.flagState).toBe("ga_cloud");

    // Critical invariant (l-cda4057c): Google Ads is configured from OAuth client creds ONLY.
    expect(caps.ads.google.configured).toBe(true);
    expect(caps.ads.google.developerTokenRequired).toBe(false);
    expect(caps.ads.google.nativeDryRun).toBe(false);
    expect(caps.ads.google.flagState).toBe("ga_cloud");

    expect(caps.ads.meta.configured).toBe(true);
    expect(caps.ads.meta.nativeDryRun).toBe(false);
    expect(caps.ads.meta.flagState).toBe("ga_cloud");

    expect(caps.ads.tiktok.configured).toBe(true);
    expect(caps.ads.tiktok.flagState).toBe("ga_cloud");

    expect(caps.ads.x.configured).toBe(false);
    expect(caps.ads.x.flagState).toBe("disabled");
  });

  it("enables BYO X Ads when X_ADS_ENABLED=true and consumer credentials are set, and disables when keys are unset", () => {
    const missingKeys = buildCapabilitiesFromConfig(
      makeTestServerConfig({
        billingEnabled: false,
        xAdsEnabled: true,
      }),
    );
    expect(missingKeys.ads.x.configured).toBe(false);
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

    expect(caps.ads.x.configured).toBe(true);
    expect(caps.ads.x.flagState).toBe("byo_only");
    expect(caps.ads.x.reason).toBeUndefined();
  });

  it("fails closed to Day-1 Cloud defaults and respects PostHog flag overrides for configured platforms", async () => {
    const cloudConfig = makeTestServerConfig({
      ...configuredPlatformOverrides(),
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
    expect(fallback.ads.google.flagState).toBe("beta_testers");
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

    // Unconfigured platform stays disabled even if PostHog says ga_cloud
    const unconfiguredCloud = buildCapabilitiesFromConfig(
      makeTestServerConfig({
        billingEnabled: true,
        posthogPublicKey: Option.some("phc_test_cloud"),
        xAdsEnabled: false,
      }),
      {
        ads_meta: "ga_cloud",
        social_instagram: "ga_cloud",
      },
    );
    expect(unconfiguredCloud.social.instagram.configured).toBe(false);
    expect(unconfiguredCloud.social.instagram.flagState).toBe("disabled");
    expect(unconfiguredCloud.ads.meta.configured).toBe(false);
    expect(unconfiguredCloud.ads.meta.flagState).toBe("disabled");
  });
});
