import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Redacted from "effect/Redacted";
import { modesOf } from "peal-domain-ads/Mode";
import { NetworkAccountId } from "peal-domain-ads/Network";
import { modesConfig } from "../../src/Ads/AdsSettings.ts";
import { hashAudienceUser, hashConversionEvent } from "../../src/Ads/AudienceHashing.ts";
import { microsOfMinorUnits } from "../../src/Platforms/GoogleAds/GoogleAdsManagement.ts";
import { googleAdsNetwork } from "../../src/Platforms/GoogleAds/GoogleAdsNetwork.ts";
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

  it.live(
    "refuses Google Ads writes when writeEnabled is false and exposes SHA-256 hashed Customer Match & conversions",
    () =>
      Effect.gen(function* () {
        const httpStub = PlatformHttp.of({
          execute: () => Effect.die("unexpected network call while readOnly"),
        } as never);
        const adapter = yield* googleAdsNetwork({
          client: {
            clientId: "synthetic-client-id",
            clientSecret: Redacted.make("synthetic-secret"),
          },
          developerToken: Redacted.make("synthetic-dev-token"),
          writeEnabled: false,
        }).pipe(Effect.provideService(PlatformHttp, httpStub));

        const reach = {
          networkAccountId: NetworkAccountId.make("google:1234567890"),
          token: Redacted.make("synthetic-refresh-token"),
        };
        const refusedCampaign = yield* Effect.exit(
          adapter.management!.createCampaign!({
            ...reach,
            name: "Blocked Campaign",
            objective: "traffic",
          }),
        );
        assert.isTrue(Exit.isFailure(refusedCampaign));

        const hashed = hashAudienceUser({ email: "google.buyer@example.invalid" })!;
        const refusedMatch = yield* Effect.exit(
          adapter.management!.addAudienceUsers!({
            ...reach,
            audienceId: "99",
            customerFileSource: "USER_PROVIDED_ONLY",
            users: [hashed],
          }),
        );
        assert.isTrue(Exit.isFailure(refusedMatch));

        const hashedConv = hashConversionEvent({
          eventId: "g-evt-1",
          eventName: "Purchase",
          eventTime: DateTime.nowUnsafe(),
          userData: { email: "google.buyer@example.invalid", clickId: "gclid-synthetic-1" },
        });
        const refusedConv = yield* Effect.exit(
          adapter.management!.sendConversionEvents!({
            ...reach,
            tagId: "55",
            events: [hashedConv],
          }),
        );
        assert.isTrue(Exit.isFailure(refusedConv));
      }),
  );
});
