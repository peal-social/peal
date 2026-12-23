import { describe, expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import type { AdNetworkAdapter } from "../src/adapters/ads/AdAdapter.ts";
import { makeGoogleAdsAdapter } from "../src/adapters/ads/GoogleAdsAdapter.ts";
import { makeMetaAdsAdapter } from "../src/adapters/ads/MetaAdsAdapter.ts";
import { makeTikTokAdsAdapter } from "../src/adapters/ads/TikTokAdsAdapter.ts";
import { makeXAdsAdapter } from "../src/adapters/ads/XAdsAdapter.ts";

/** A network with campaigns running on 100.00 and 50.00 a day, next to paused and lifetime ones. */
interface PretendNetwork {
  readonly adapter: AdNetworkAdapter;
  readonly budgetRef: string;
  /** What the adapter stored before a budget change, for this many minor units. */
  readonly budgetSnapshot: (minorUnits: number) => string;
  readonly externalAccountId: string;
  readonly name: string;
  readonly runningSnapshot: string;
  readonly targetRef: string;
  readonly writes: () => number;
}

const stub = (respond: (url: string, isWrite: boolean) => unknown) => {
  let writes = 0;
  const client = HttpClient.make((request) =>
    Effect.sync(() => {
      const search = request.url.includes(":search") || request.url.includes("/get/");
      const isWrite = request.method !== "GET" && !search;
      writes += isWrite ? 1 : 0;

      return HttpClientResponse.fromWeb(
        request,
        Response.json(respond(request.url, isWrite), { status: 200 }),
      );
    }),
  );

  return { client, writes: () => writes };
};

const pretendMeta = (): PretendNetwork => {
  const http = stub((url) => {
    if (url.includes("/adsets")) {
      return { data: [{ daily_budget: "5000", id: "set_1" }, { id: "set_lifetime" }] };
    }
    if (url.includes("/campaigns")) {
      return { data: [{ daily_budget: "10000", id: "camp_1" }, { id: "camp_set_budget" }] };
    }

    return { account_id: "555", daily_budget: "10000", id: "camp_1", status: "ACTIVE" };
  });

  return {
    adapter: makeMetaAdsAdapter(http.client),
    budgetRef: "camp_1",
    budgetSnapshot: String,
    externalAccountId: "act_555",
    name: "Meta",
    runningSnapshot: "ACTIVE",
    targetRef: "camp_1",
    writes: http.writes,
  };
};

const pretendGoogle = (): PretendNetwork => {
  const campaign = (id: string, budget: string, amountMicros: string) => ({
    campaign: { resourceName: `customers/123/campaigns/${id}`, status: "ENABLED" },
    campaignBudget: { amountMicros, resourceName: `customers/123/campaignBudgets/${budget}` },
  });
  const http = stub(() => ({
    results: [
      campaign("1", "7", "100000000"),
      // Shares the first campaign's budget, so Google spends it once.
      campaign("2", "7", "100000000"),
      campaign("3", "8", "50000000"),
    ],
  }));

  return {
    adapter: makeGoogleAdsAdapter(http.client),
    budgetRef: "customers/123/campaignBudgets/7",
    budgetSnapshot: (minorUnits) =>
      `customers/123/campaignBudgets/7|${String(minorUnits * 10_000)}`,
    externalAccountId: "123",
    name: "Google",
    runningSnapshot: "ENABLED",
    targetRef: "customers/123/campaigns/1",
    writes: http.writes,
  };
};

const pretendTikTok = (): PretendNetwork => {
  const row = (id: string, budget: number, budgetMode: string, status: string) => ({
    budget,
    budget_mode: budgetMode,
    campaign_id: id,
    operation_status: status,
  });
  const http = stub((_url, isWrite) => ({
    code: 0,
    data: isWrite
      ? {}
      : {
          list: [
            row("tt_1", 100, "BUDGET_MODE_DAY", "ENABLE"),
            row("tt_2", 50, "BUDGET_MODE_DYNAMIC_DAILY_BUDGET", "ENABLE"),
            row("tt_paused", 70, "BUDGET_MODE_DAY", "DISABLE"),
            row("tt_lifetime", 900, "BUDGET_MODE_TOTAL", "ENABLE"),
          ],
          page_info: { page: 1, total_page: 1 },
        },
    message: "OK",
  }));

  return {
    adapter: makeTikTokAdsAdapter(http.client),
    budgetRef: "tt_1",
    budgetSnapshot: String,
    externalAccountId: "700",
    name: "TikTok",
    runningSnapshot: "ENABLE",
    targetRef: "tt_1",
    writes: http.writes,
  };
};

const pretendX = (): PretendNetwork => {
  const campaign = (id: string, micros: number, status: string) => ({
    daily_budget_amount_local_micro: micros,
    entity_status: status,
    id,
  });
  const http = stub((url) =>
    /campaigns\/x_1/u.test(url)
      ? { data: campaign("x_1", 100_000_000, "ACTIVE") }
      : {
          data: [
            campaign("x_1", 100_000_000, "ACTIVE"),
            campaign("x_2", 50_000_000, "ACTIVE"),
            campaign("x_paused", 70_000_000, "PAUSED"),
          ],
        },
  );

  return {
    adapter: makeXAdsAdapter(http.client, {
      consumerKey: "synthetic",
      consumerSecret: "synthetic",
      enabled: true,
    }),
    budgetRef: "x_1",
    budgetSnapshot: String,
    externalAccountId: "18ce54",
    name: "X",
    runningSnapshot: "ACTIVE",
    targetRef: "x_1",
    writes: http.writes,
  };
};

const credentialsFor = (network: PretendNetwork) => ({
  accessToken: Redacted.make("synthetic:synthetic"),
  currency: "USD",
  externalAccountId: network.externalAccountId,
});

describe.each(
  [pretendMeta, pretendGoogle, pretendTikTok, pretendX].map((make) => [make().name, make]),
)("%s live budgets", (_name, make) => {
  test("reads the campaign a proposal is about", async () => {
    const network = make();
    const live = await Effect.runPromise(
      network.adapter.readCampaignBudget({
        credentials: credentialsFor(network),
        targetRef: network.targetRef,
      }),
    );

    expect(live).toEqual({
      active: true,
      budgetRef: network.budgetRef,
      dailyBudgetCents: 10_000,
    });
  });

  test("adds up the daily budgets that run", async () => {
    const network = make();
    const total = network.adapter.fetchActiveDailyBudget?.(credentialsFor(network));

    expect(total === undefined ? undefined : await Effect.runPromise(total)).toBe(15_000);
  });

  test("does not change a budget that moved since the approval", async () => {
    const network = make();
    const outcome = await Effect.runPromise(
      network.adapter
        .applyAndVerify({
          credentials: credentialsFor(network),
          currentDailyBudgetCents: 8000,
          field: "daily_budget",
          kind: "updateBudget",
          proposedDailyBudgetCents: 12_000,
          proposedValue: "120.00 USD/day",
          targetRef: network.targetRef,
        })
        .pipe(Effect.result),
    );

    expect(Result.isFailure(outcome) ? outcome.failure.reason : "").toContain(
      "not the 80.00 USD this change was approved from",
    );
    expect(network.writes()).toBe(0);
  });

  test("does not roll back to a budget above the limit it was given", async () => {
    const network = make();
    const rollback = (previousValueSnapshot: string, maxDailyBudgetCents: number) =>
      Effect.runPromise(
        network.adapter
          .rollbackChange({
            credentials: credentialsFor(network),
            field: "daily_budget",
            maxDailyBudgetCents,
            previousValueSnapshot,
            targetRef: network.targetRef,
          })
          .pipe(Effect.result),
      );

    expect(Result.isFailure(await rollback(network.budgetSnapshot(9000), 8999))).toBe(true);
    expect(Result.isFailure(await rollback(network.runningSnapshot, 9999))).toBe(true);
    expect(network.writes()).toBe(0);

    expect(Result.isSuccess(await rollback(network.budgetSnapshot(9000), 9000))).toBe(true);
    expect(Result.isSuccess(await rollback(network.runningSnapshot, 10_000))).toBe(true);
    expect(network.writes()).toBe(2);
  });
});

test("Meta does not read a campaign of another ad account", async () => {
  const network = pretendMeta();
  const outcome = await Effect.runPromise(
    network.adapter
      .readCampaignBudget({
        credentials: { ...credentialsFor(network), externalAccountId: "act_999" },
        targetRef: "camp_1",
      })
      .pipe(Effect.result),
  );

  expect(Result.isFailure(outcome) ? outcome.failure.kind : "").toBe("permission_denied");
});

test("Meta creates a paused campaign on the budget the owner approved", async () => {
  const bodies: string[] = [];
  const client = HttpClient.make((request) =>
    Effect.sync(() => {
      if (request.method === "POST") {
        bodies.push(
          `${request.url} ${request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : JSON.stringify(request.body)}`,
        );
      }

      return HttpClientResponse.fromWeb(
        request,
        Response.json({ account_id: "555", id: "camp_new", status: "PAUSED" }),
      );
    }),
  );
  await Effect.runPromise(
    makeMetaAdsAdapter(client).applyAndVerify({
      credentials: {
        accessToken: Redacted.make("synthetic"),
        currency: "USD",
        externalAccountId: "act_555",
      },
      field: "campaign",
      kind: "createPausedCampaign",
      proposedDailyBudgetCents: 4500,
      proposedValue: "Synthetic campaign",
      targetRef: "new",
    }),
  );

  expect(bodies).toHaveLength(1);
  expect(bodies[0]).toMatch(/daily_budget\D+4500\b/u);
});
