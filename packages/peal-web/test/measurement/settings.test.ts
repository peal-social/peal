// The web app's own measurement settings, and whom they measure.
import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, Effect } from "effect";

import { measurementOf, webMeasurementConfig } from "#measurement/settings.ts";

const read = (env: Record<string, string>) =>
  Effect.gen(function* readSettings() {
    return yield* webMeasurementConfig;
  }).pipe(
    Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(env)))
  );

const token = "phc_synthetic0token";

describe("the web app's measurement settings", () => {
  it.effect("measure nothing while PEAL_POSTHOG_WEB is off", () =>
    Effect.gen(function* off() {
      assert.isNull(yield* read({ PEAL_POSTHOG_KEY: token }));
      assert.isNull(
        yield* read({ PEAL_POSTHOG_KEY: token, PEAL_POSTHOG_WEB: "off" })
      );
    })
  );

  it.effect("read the token, the environment and the ids excluded", () =>
    Effect.gen(function* on() {
      const settings = yield* read({
        NODE_ENV: "production",
        PEAL_POSTHOG_EXCLUDED_IDS: " user-a , ws_b,,",
        PEAL_POSTHOG_KEY: token,
        PEAL_POSTHOG_WEB: "on",
      });

      assert.deepStrictEqual(settings, {
        environment: "production",
        excluded: ["user-a", "ws_b"],
        token,
      });
    })
  );

  it.effect("name the environment PEAL_POSTHOG_ENVIRONMENT gives", () =>
    Effect.gen(function* environment() {
      const settings = yield* read({
        PEAL_POSTHOG_ENVIRONMENT: "sandbox",
        PEAL_POSTHOG_KEY: token,
        PEAL_POSTHOG_WEB: "on",
      });

      assert.strictEqual(settings?.environment, "sandbox");
    })
  );
});

describe(measurementOf, () => {
  const web = { environment: "development", excluded: ["user-x"], token };

  it("measures a person anonymously while they made no choice", () => {
    assert.deepStrictEqual(
      measurementOf(web, { impersonatedBy: null, userId: "user-a" }),
      {
        consent: "undecided",
        decidedAt: null,
        environment: "development",
        excludedWorkspaceIds: ["user-x"],
        token,
      }
    );
  });

  it("starts from the choice the server keeps for the person", () => {
    const choice = {
      choice: "granted" as const,
      decidedAt: "2026-11-30T10:00:00.000Z",
    };

    assert.deepInclude(
      measurementOf(web, { choice, impersonatedBy: null, userId: "user-a" }),
      { consent: "granted", decidedAt: "2026-11-30T10:00:00.000Z" }
    );
  });

  it("measures nothing where the web app does not, for staff acting as someone, or an excluded person", () => {
    assert.isNull(
      measurementOf(null, { impersonatedBy: null, userId: "user-a" })
    );
    assert.isNull(
      measurementOf(web, { impersonatedBy: "staff-a", userId: "user-a" })
    );
    assert.isNull(
      measurementOf(web, { impersonatedBy: null, userId: "user-x" })
    );
  });
});
