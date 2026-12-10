import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Redacted from "effect/Redacted";
import { AdAccountId } from "peal-domain-ads/AdAccount/AdAccount.id";
import { BoostId } from "peal-domain-ads/Boost/Boost.id";
import { NetworkAccountId } from "peal-domain-ads/Network";
import {
  asArray,
  asRecord,
  managementBridge,
  microsFromMinor,
  minorFromDecimal,
  minorFromMicros,
  numOf,
  parseIso,
  rawAccountId,
  strOf,
  toSdkReadError,
  toSdkWriteError,
} from "../../src/Ads/AdapterHelpers.ts";

describe("Ads AdapterHelpers", () => {
  it("normalizes records, arrays, numbers, currency units, and account IDs", () => {
    assert.deepStrictEqual(asRecord(null), {});
    assert.deepStrictEqual(asRecord([1, 2]), {});
    assert.deepStrictEqual(asRecord({ a: 1 }), { a: 1 });
    assert.deepStrictEqual(asArray([{ id: "1" }, "bad"]), [{ id: "1" }, {}]);
    assert.strictEqual(strOf(42), "42");
    assert.strictEqual(strOf(null, "fallback"), "fallback");
    assert.strictEqual(numOf("12.5"), 12.5);
    assert.strictEqual(numOf("NaN", 7), 7);
    assert.strictEqual(microsFromMinor(250), 2_500_000);
    assert.strictEqual(minorFromMicros("2500000"), 250);
    assert.strictEqual(minorFromDecimal("12.34"), 1234);
    assert.strictEqual(rawAccountId(NetworkAccountId.make("tiktok:98765")), "98765");
    assert.isNotNull(parseIso("2026-01-15T10:00:00Z"));
    assert.isNull(parseIso("not-a-date"));
  });

  it("maps SDK errors and flags lost writes as OutcomeUnknown", () => {
    assert.strictEqual(toSdkReadError({ _tag: "Unauthorized" })._tag, "TokenRejected");
    assert.strictEqual(toSdkReadError({ _tag: "TooManyRequests" })._tag, "NetworkUnavailable");
    const lost = new HttpClientError.HttpClientError({
      reason: new HttpClientError.TransportError({
        request: HttpClientRequest.get("https://ads.example.test/v1/campaigns"),
        cause: { _tag: "NoAnswer", sent: "lost", reason: null },
      }),
    });
    assert.strictEqual(toSdkWriteError(lost)._tag, "OutcomeUnknown");
  });

  it.effect("managementBridge returns Unknown from find() and maps campaign snapshots", () =>
    Effect.gen(function* () {
      const bridge = managementBridge(
        {
          listCampaigns: () =>
            Effect.succeed({
              items: [
                {
                  id: "c-1",
                  name: "Launch",
                  status: "active",
                  objective: "traffic",
                  buyingType: "AUCTION",
                  dailyBudget: null,
                  lifetimeBudget: null,
                  spendCap: null,
                  specialAdCategories: [],
                  createdAt: null,
                  updatedAt: null,
                },
              ],
              nextCursor: null,
            }),
          getCampaign: () =>
            Effect.succeed({
              id: "c-1",
              name: "Launch",
              status: "active",
              objective: "traffic",
              buyingType: "AUCTION",
              dailyBudget: null,
              lifetimeBudget: null,
              spendCap: null,
              specialAdCategories: [],
              createdAt: null,
              updatedAt: null,
            }),
          setCampaignStatus: () =>
            Effect.succeed({
              id: "c-1",
              name: "Launch",
              status: "paused",
              objective: "traffic",
              buyingType: "AUCTION",
              dailyBudget: null,
              lifetimeBudget: null,
              spendCap: null,
              specialAdCategories: [],
              createdAt: null,
              updatedAt: null,
            }),
          queryInsights: () => Effect.succeed([]),
        },
        { insightsLevel: "campaign" },
      );

      const account = NetworkAccountId.make("reddit:acct-1");
      const token = Redacted.make("synthetic-token");
      const found = yield* bridge.find({
        networkAccountId: account,
        token,
        boostId: BoostId.make("01960000-0000-7000-8000-000000000001"),
        object: "campaign",
      });
      assert.deepStrictEqual(found, { _tag: "Unknown" });

      const running = yield* bridge.isRunning({
        networkAccountId: account,
        token,
        objectId: "c-1",
      });
      assert.deepStrictEqual(running, { _tag: "Found", running: true });

      const snap = yield* bridge.read({
        networkAccountId: account,
        adAccountId: AdAccountId.make("reddit:acct-1@ws-1"),
        token,
        since: "2026-01-01",
      });
      assert.strictEqual(snap.campaigns.length, 1);
      assert.strictEqual(snap.campaigns[0]?.status, "active");
    }),
  );
});
