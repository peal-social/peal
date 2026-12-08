import { describe, expect, it } from "@effect/vitest";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { webMeasurementEnvironment } from "../src/Web.ts";

describe("webMeasurementEnvironment", () => {
  it("returns empty when both PEAL_POSTHOG_WEB and PEAL_POSTHOG_SITE are unset or off", () => {
    expect(
      webMeasurementEnvironment({
        webMode: Option.none(),
        siteMode: Option.some("off"),
        key: Option.some(Redacted.make("phc_syntheticToken123")),
        host: Option.some("https://eu.i.posthog.com"),
        environment: Option.some("production"),
        excludedIds: Option.none(),
      }),
    ).toStrictEqual({});
  });

  it("forwards enabled measurement modes and PostHog settings to the Web service", () => {
    const key = Redacted.make("phc_syntheticToken123");
    const env = webMeasurementEnvironment({
      webMode: Option.some("on"),
      siteMode: Option.some("on"),
      key: Option.some(key),
      host: Option.some("https://eu.i.posthog.com"),
      environment: Option.some("production"),
      excludedIds: Option.some("usr_1,ws_2"),
    });
    expect(env).toStrictEqual({
      PEAL_POSTHOG_WEB: "on",
      PEAL_POSTHOG_SITE: "on",
      PEAL_POSTHOG_KEY: key,
      PEAL_POSTHOG_HOST: "https://eu.i.posthog.com",
      PEAL_POSTHOG_ENVIRONMENT: "production",
      PEAL_POSTHOG_EXCLUDED_IDS: "usr_1,ws_2",
    });
  });
});
