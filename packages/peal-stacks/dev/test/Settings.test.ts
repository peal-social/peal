import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import { devImages, readDevSettings } from "../src/Settings.ts";

const withEnvironment = (env: Record<string, string>) =>
  Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromEnv({ env }));

describe("the development stack", () => {
  it.each(Object.entries(devImages))("pins %s by tag and digest", (_name, image) => {
    assert.match(image, /^[^@\s]+:[^@\s]*\d[^@\s]*@sha256:[\da-f]{64}$/u);
  });

  it.effect("listens where the guides and the tests look, unless told otherwise", () =>
    Effect.gen(function* () {
      const settings = yield* readDevSettings.pipe(withEnvironment({}));
      assert.deepStrictEqual(
        [
          settings.postgres.port,
          settings.s3.port,
          settings.s3.filerPort,
          settings.mailpit.smtpPort,
          settings.mailpit.port,
          settings.stripeMock.port,
        ],
        [15_432, 18_333, 18_888, 11_025, 18_025, 12_111],
      );
      assert.strictEqual(settings.s3.bucket, "peal-media");
      assert.strictEqual(settings.telemetry.enabled, false);
      assert.deepStrictEqual(
        [settings.telemetry.uiPort, settings.telemetry.grpcPort, settings.telemetry.httpPort],
        [13_000, 14_317, 14_318],
      );

      const moved = yield* readDevSettings.pipe(
        withEnvironment({ PEAL_POSTGRES_PORT: "25432", PEAL_DEV_TELEMETRY: "on" }),
      );
      assert.strictEqual(moved.postgres.port, 25_432);
      assert.strictEqual(moved.telemetry.enabled, true);
    }),
  );
});
