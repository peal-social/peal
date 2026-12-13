import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Redacted from "effect/Redacted";
import { modesOf } from "peal-domain-ads/Mode";
import { NetworkAccountId } from "peal-domain-ads/Network";
import { NetworkRefused } from "peal-domain-ads/Placement/NetworkErrors";
import { modesConfig } from "../../src/Ads/AdsSettings.ts";
import {
  makeGoogleAdsManagement,
  microsOfMinorUnits,
} from "../../src/Platforms/GoogleAds/GoogleAdsManagement.ts";
import { PlatformHttp } from "../../src/Platforms/PlatformHttp.ts";

describe("Phase D1 — Google Ads Write (operator switch, micros math & write guard)", () => {
  it.live("keeps Google Ads read-only unless PEAL_ADS_GOOGLE_WRITE=on is set", () =>
    Effect.gen(function* () {
      const readModes = (env: Record<string, string>) =>
        modesConfig.pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(env))));

      const defaultOff = yield* Effect.exit(
        readModes({ PEAL_ADS: "spend", PEAL_ADS_NETWORKS: "meta,google" }),
      );
      assert.deepStrictEqual(defaultOff, Exit.succeed(modesOf({ meta: "spend", google: "read" })));

      const writeOn = yield* Effect.exit(
        readModes({
          PEAL_ADS: "spend",
          PEAL_ADS_NETWORKS: "meta,google",
          PEAL_ADS_GOOGLE_WRITE: "on",
        }),
      );
      assert.deepStrictEqual(writeOn, Exit.succeed(modesOf({ meta: "spend", google: "spend" })));
    }),
  );

  it("converts integer minor units to Google Ads micros using exact BigInt arithmetic", () => {
    assert.strictEqual(microsOfMinorUnits(1_500, "EUR"), "15000000");
    assert.strictEqual(microsOfMinorUnits(1_500, "USD"), "15000000");
    assert.strictEqual(microsOfMinorUnits(1_500, "JPY"), "1500000000");
    assert.strictEqual(microsOfMinorUnits(0, "EUR"), "0");
  });

  it.effect(
    "refuses every write as readOnly, before reaching Google, unless writes are enabled",
    () =>
      Effect.gen(function* () {
        const reached: Array<string> = [];
        const management = (writeEnabled: boolean) =>
          makeGoogleAdsManagement({
            http: PlatformHttp.of({ send: () => Effect.die("no network in this test") }),
            headers: {},
            writeEnabled,
            accessFor: () => Effect.sync(() => (reached.push("access"), "synthetic-access")),
          });
        const reach = {
          networkAccountId: NetworkAccountId.make("google:1234567890"),
          token: Redacted.make("synthetic-refresh-token"),
        };
        const writes = (writeEnabled: boolean): ReadonlyArray<Effect.Effect<unknown, unknown>> => {
          const m = management(writeEnabled);
          return [
            m.createCampaign!({ ...reach, name: "Blocked", objective: "traffic" }),
            m.addAudienceUsers!({
              ...reach,
              audienceId: "99",
              customerFileSource: "USER_PROVIDED_ONLY",
              users: [],
            }),
            m.sendConversionEvents!({ ...reach, tagId: "55", events: [] }),
          ];
        };

        const readOnly = NetworkRefused.make({ kind: "other", code: "readOnly" });
        for (const write of writes(false)) {
          const exit = yield* Effect.exit(write);
          assert.deepStrictEqual(exit, Exit.fail(readOnly));
        }
        assert.deepStrictEqual(reached, []);

        for (const write of writes(true)) yield* Effect.exit(write);
        assert.deepStrictEqual(reached, ["access", "access", "access"]);
      }),
  );
});
