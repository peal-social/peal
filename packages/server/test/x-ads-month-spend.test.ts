import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import { pipe } from "effect/Function";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Redacted from "effect/Redacted";
import type * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { makeXAdsAdapter } from "../src/adapters/ads/XAdsAdapter.ts";

/** What X allows one user token in 15 minutes. */
const STATS_REQUESTS_ALLOWED = 250;

interface FakeCampaign {
  readonly activity?: {
    readonly from: string;
    readonly placements: readonly string[];
    readonly to: string;
  };
  readonly deleted: boolean;
  readonly id: string;
}

const hasActivity = (campaign: FakeCampaign): campaign is Required<FakeCampaign> =>
  campaign.activity !== undefined;

/** A fake X that bills $1 for every campaign, placement and window it is asked about. */
const makeFakeX = (campaigns: readonly FakeCampaign[]) => {
  const statsRequests: string[] = [];
  const client = HttpClient.make((request) =>
    Effect.sync(() => {
      const { pathname, searchParams } = new URL(request.url);
      const reply = (body: Schema.Json, status = 200) =>
        HttpClientResponse.fromWeb(request, Response.json(body, { status }));

      if (pathname.endsWith("/campaigns")) {
        return reply({
          data: campaigns.map(({ deleted, id }) => ({ deleted, id, name: id })),
          next_cursor: null,
        });
      }
      if (pathname.endsWith("/active_entities")) {
        expect(searchParams.get("entity")).toBe("CAMPAIGN");

        return reply({
          data: pipe(
            campaigns,
            Array.filter(hasActivity),
            Array.map(({ activity, id }) => ({
              activity_end_time: activity.to,
              activity_start_time: activity.from,
              entity_id: id,
              placements: activity.placements,
            })),
          ),
        });
      }

      const ids = (searchParams.get("entity_ids") ?? "").split(",");
      const start = searchParams.get("start_time") ?? "";
      const placement = searchParams.get("placement") ?? "";
      statsRequests.push(`${placement} ${start.slice(0, 10)} ${ids.join(",")}`);
      if (statsRequests.length > STATS_REQUESTS_ALLOWED) {
        return reply({ errors: [{ code: "TOO_MANY_REQUESTS", message: "Rate limited" }] }, 429);
      }

      return reply({
        data: ids.map((id) => ({
          id,
          id_data: [
            {
              metrics: { billed_charge_local_micro: [1_000_000], clicks: [2], impressions: [10] },
            },
          ],
        })),
      });
    }),
  );

  return { client, statsRequests };
};

const readSpend = (client: HttpClient.HttpClient) =>
  makeXAdsAdapter(client, {
    consumerKey: "ck_x",
    consumerSecret: "cs_x",
    enabled: true,
  })
    .fetchCampaignSnapshots({
      attributionWindow: "7d_click",
      conversionAction: "purchase",
      credentials: {
        accessToken: Redacted.make("tok_x:sec_x"),
        currency: "USD",
        externalAccountId: "18ce54d4x5t",
      },
    })
    .pipe(Effect.map((rows) => rows.map((row) => [row.externalCampaignId, row.spendUsdCents])));

const allMonth = {
  from: "2026-12-01T00:12:00Z",
  placements: ["ALL_ON_TWITTER"],
  to: "2026-12-30T11:40:00Z",
};

describe("month spend of an X ad account", () => {
  it.effect("is read within X's request limit however many campaigns were ever deleted", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.UTC(2026, 11, 30, 12));
      const fakeX = makeFakeX([
        { activity: allMonth, deleted: false, id: "live" },
        { deleted: false, id: "idle" },
        { activity: allMonth, deleted: true, id: "deleted_this_month" },
        ...globalThis.Array.from({ length: 1500 }, (_, index) => ({
          deleted: true,
          id: `old_${String(index)}`,
        })),
      ]);

      const spend = yield* readSpend(fakeX.client);
      expect(spend).toEqual([
        ["live", 500],
        ["idle", 0],
        ["deleted_this_month", 500],
      ]);
      expect(fakeX.statsRequests).toHaveLength(5);
    }),
  );

  it.effect(
    "includes the Spotlight and Trend placements, and only asks where there is activity",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(Date.UTC(2026, 11, 10, 12));
        const fakeX = makeFakeX([
          { activity: allMonth, deleted: false, id: "timeline" },
          {
            activity: {
              from: "2026-12-09T08:00:00Z",
              placements: ["ALL_ON_TWITTER", "SPOTLIGHT", "TREND"],
              to: "2026-12-10T08:00:00Z",
            },
            deleted: false,
            id: "takeover",
          },
        ]);

        const spend = yield* readSpend(fakeX.client);
        expect(spend).toEqual([
          ["timeline", 200],
          ["takeover", 300],
        ]);
        expect(fakeX.statsRequests.toSorted()).toEqual([
          "ALL_ON_TWITTER 2026-12-01 timeline",
          "ALL_ON_TWITTER 2026-12-08 timeline,takeover",
          "SPOTLIGHT 2026-12-08 takeover",
          "TREND 2026-12-08 takeover",
        ]);
      }),
  );
});
