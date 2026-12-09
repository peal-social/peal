import { describe, expect, it } from "@effect/vitest";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { webMeasurementEnvironment, webSupportEnvironment } from "../src/Web.ts";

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

describe("webSupportEnvironment", () => {
  it("returns empty when PEAL_CRISP_WEBSITE_ID is unset or blank", () => {
    expect(webSupportEnvironment(Option.none())).toStrictEqual({});
    expect(webSupportEnvironment(Option.some("   "))).toStrictEqual({});
  });

  it("forwards trimmed PEAL_CRISP_WEBSITE_ID to the Web service", () => {
    expect(
      webSupportEnvironment(Option.some(" 4d7aa8f1-6f97-4c6a-bcd8-79850beab6dc ")),
    ).toStrictEqual({
      PEAL_CRISP_WEBSITE_ID: "4d7aa8f1-6f97-4c6a-bcd8-79850beab6dc",
    });
  });
});
