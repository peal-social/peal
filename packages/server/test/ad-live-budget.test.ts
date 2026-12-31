import { describe, expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import type { AdNetworkAdapter, LiveCampaignBudget } from "../src/adapters/ads/AdAdapter.ts";
import { previousValueBeforeAnyRun } from "../src/adapters/ads/AdAdapter.ts";
import { makeGoogleAdsAdapter } from "../src/adapters/ads/GoogleAdsAdapter.ts";
import { makeMetaAdsAdapter } from "../src/adapters/ads/MetaAdsAdapter.ts";
import { makeTikTokAdsAdapter } from "../src/adapters/ads/TikTokAdsAdapter.ts";
import { makeXAdsAdapter } from "../src/adapters/ads/XAdsAdapter.ts";

/** A network with campaigns running on 100.00 and 50.00 a day, next to paused and lifetime ones. */
interface PretendNetwork {
  readonly adapter: AdNetworkAdapter;
  readonly budgetRef: string;
  /** What the adapter also tells an approver about the campaign. */
  readonly details: Partial<LiveCampaignBudget>;
  /** What the adapter stored before a budget change, for this many minor units. */
  readonly budgetSnapshot: (minorUnits: number) => string;
  readonly externalAccountId: string;
  readonly name: string;
  /** What the network spends a day, by the campaign or shared budget it counts under. */
  readonly running: readonly { readonly dailyBudgetCents: number; readonly targetRef: string }[];
  readonly runningSnapshot: string;
  readonly targetRef: string;
  /** The next budget the network is told to set. Until then its budgets don't move. */
  readonly takeBudget: (minorUnits: number) => void;
  readonly writes: () => number;
}

const textOf = (request: HttpClientRequest.HttpClientRequest): string =>
  `${request.url} ${JSON.stringify(request.urlParams)} ${
    request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : ""
  }`;

/** The campaign the tests change: its budget, in minor units, and whether it runs. */
interface LiveCampaign {
  readonly budget: number;
  readonly running: boolean;
}

const stub = (respond: (url: string, isWrite: boolean, live: LiveCampaign) => unknown) => {
  let writes = 0;
  let live: LiveCampaign = { budget: 10_000, running: true };
  let next = live.budget;
  const client = HttpClient.make((request) =>
    Effect.sync(() => {
      const search = request.url.includes(":search") || request.url.includes("/get/");
      const isWrite = request.method !== "GET" && !search;
      writes += isWrite ? 1 : 0;
      if (isWrite) {
        const text = textOf(request);
        live = {
          budget: next,
          running: !/PAUSED|DISABLE/u.test(text) && (live.running || /ACTIVE|ENABLE/u.test(text)),
        };
      }

      return HttpClientResponse.fromWeb(
        request,
        Response.json(respond(request.url, isWrite, live), { status: 200 }),
      );
    }),
  );

  return {
    client,
    takeBudget: (minorUnits: number) => {
      next = minorUnits;
    },
    writes: () => writes,
  };
};

const pretendMeta = (): PretendNetwork => {
  const http = stub((url, _isWrite, live) => {
    if (url.includes("/adsets")) {
      return {
        data: [
          { campaign_id: "camp_set_budget", daily_budget: "3000", id: "set_1" },
          { campaign_id: "camp_set_budget", daily_budget: "2000", id: "set_2" },
          { campaign_id: "camp_set_budget", id: "set_lifetime" },
        ],
      };
    }
    if (url.includes("/campaigns")) {
      return { data: [{ daily_budget: "10000", id: "camp_1" }, { id: "camp_set_budget" }] };
    }

    return {
      account_id: "555",
      daily_budget: String(live.budget),
      id: "camp_1",
      name: "Winter launch",
      status: live.running ? "ACTIVE" : "PAUSED",
    };
  });

  return {
    adapter: makeMetaAdsAdapter(http.client),
    budgetRef: "camp_1",
    details: { budgetLevel: "campaign", targetName: "Winter launch" },
    budgetSnapshot: String,
    externalAccountId: "act_555",
    name: "Meta",
    running: [
      { dailyBudgetCents: 10_000, targetRef: "camp_1" },
      { dailyBudgetCents: 5000, targetRef: "camp_set_budget" },
    ],
    runningSnapshot: "ACTIVE",
    targetRef: "camp_1",
    takeBudget: http.takeBudget,
    writes: http.writes,
  };
};

const pretendGoogle = (): PretendNetwork => {
  const campaign = (
    id: string,
    {
      amountMicros,
      budget,
      name,
      status = "ENABLED",
    }: {
      readonly amountMicros: string;
      readonly budget: string;
      readonly name?: string;
      readonly status?: string;
    },
  ) => ({
    campaign: {
      ...(name !== undefined ? { name } : {}),
      resourceName: `customers/123/campaigns/${id}`,
      status,
    },
    campaignBudget: {
      amountMicros,
      explicitlyShared: false,
      resourceName: `customers/123/campaignBudgets/${budget}`,
    },
  });
  const http = stub((_url, _isWrite, live) => ({
    results: [
      campaign("1", {
        amountMicros: String(live.budget * 10_000),
        budget: "7",
        name: "Winter launch",
        status: live.running ? "ENABLED" : "PAUSED",
      }),
      // Shares the first campaign's budget, so Google spends it once.
      campaign("2", { amountMicros: String(live.budget * 10_000), budget: "7" }),
      campaign("3", { amountMicros: "50000000", budget: "8" }),
    ],
  }));

  return {
    adapter: makeGoogleAdsAdapter(http.client),
    budgetRef: "customers/123/campaignBudgets/7",
    details: {
      budgetLevel: "campaign",
      canonicalTargetRef: "customers/123/campaigns/1",
      targetName: "Winter launch",
    },
    budgetSnapshot: (minorUnits) =>
      `customers/123/campaignBudgets/7|${String(minorUnits * 10_000)}`,
    externalAccountId: "123",
    name: "Google",
    running: [
      { dailyBudgetCents: 10_000, targetRef: "customers/123/campaignBudgets/7" },
      { dailyBudgetCents: 5000, targetRef: "customers/123/campaigns/3" },
    ],
    runningSnapshot: "ENABLED",
    targetRef: "customers/123/campaigns/1",
    takeBudget: http.takeBudget,
    writes: http.writes,
  };
};

const pretendTikTok = (): PretendNetwork => {
  const row = (
    id: string,
    {
      budget,
      budgetMode,
      status,
    }: { readonly budget: number; readonly budgetMode: string; readonly status: string },
  ) => ({
    budget,
    budget_mode: budgetMode,
    campaign_id: id,
    operation_status: status,
  });
  const adGroup = (
    id: string,
    {
      budget,
      campaignId,
      secondaryStatus = "ADGROUP_STATUS_DELIVERY_OK",
      status = "ENABLE",
    }: {
      readonly budget: number;
      readonly campaignId: string;
      readonly secondaryStatus?: string;
      readonly status?: string;
    },
  ) => ({
    adgroup_id: id,
    budget,
    budget_mode: "BUDGET_MODE_DAY",
    campaign_id: campaignId,
    operation_status: status,
    secondary_status: secondaryStatus,
  });
  const smartPlus = (live: LiveCampaign) => [
    {
      ...row("tt_1", {
        budget: live.budget / 100,
        budgetMode: "BUDGET_MODE_DAY",
        status: live.running ? "ENABLE" : "DISABLE",
      }),
      campaign_name: "Winter launch",
    },
    row("tt_2", { budget: 50, budgetMode: "BUDGET_MODE_DYNAMIC_DAILY_BUDGET", status: "ENABLE" }),
    row("tt_paused", { budget: 70, budgetMode: "BUDGET_MODE_DAY", status: "DISABLE" }),
    row("tt_lifetime", { budget: 900, budgetMode: "BUDGET_MODE_TOTAL", status: "ENABLE" }),
  ];
  const lists = (url: string, live: LiveCampaign) => {
    if (url.includes("/smart_plus/campaign/get/")) {
      return smartPlus(live);
    }
    if (url.includes("/campaign/get/")) {
      return [
        // In both listings, and spent once.
        row("tt_1", { budget: 100, budgetMode: "BUDGET_MODE_DAY", status: "ENABLE" }),
        row("tt_standard", { budget: 90, budgetMode: "BUDGET_MODE_DAY", status: "ENABLE" }),
        row("tt_ad_group_budgets", {
          budget: 0,
          budgetMode: "BUDGET_MODE_INFINITE",
          status: "ENABLE",
        }),
      ];
    }
    if (url.includes("/smart_plus/adgroup/get/")) {
      return [];
    }

    return [
      adGroup("group_1", { budget: 20, campaignId: "tt_ad_group_budgets" }),
      adGroup("group_2", { budget: 10, campaignId: "tt_ad_group_budgets" }),
      adGroup("group_off", { budget: 40, campaignId: "tt_ad_group_budgets", status: "DISABLE" }),
      adGroup("group_ended", {
        budget: 40,
        campaignId: "tt_ad_group_budgets",
        secondaryStatus: "ADGROUP_STATUS_TIME_DONE",
        status: "ENABLE",
      }),
      // Its campaign has a daily budget of its own, which caps it.
      adGroup("group_capped", { budget: 30, campaignId: "tt_standard" }),
      adGroup("group_of_paused", { budget: 30, campaignId: "tt_paused" }),
    ];
  };
  const http = stub((url, isWrite, live) => ({
    code: 0,
    data: isWrite ? {} : { list: lists(url, live), page_info: { page: 1, total_page: 1 } },
    message: "OK",
  }));

  return {
    adapter: makeTikTokAdsAdapter(http.client),
    budgetRef: "tt_1",
    details: { budgetLevel: "campaign", targetName: "Winter launch" },
    budgetSnapshot: String,
    externalAccountId: "700",
    name: "TikTok",
    running: [
      { dailyBudgetCents: 10_000, targetRef: "tt_1" },
      { dailyBudgetCents: 9000, targetRef: "tt_standard" },
      { dailyBudgetCents: 5000, targetRef: "tt_2" },
      { dailyBudgetCents: 3000, targetRef: "tt_ad_group_budgets" },
    ],
    runningSnapshot: "ENABLE",
    targetRef: "tt_1",
    takeBudget: http.takeBudget,
    writes: http.writes,
  };
};

const pretendX = (): PretendNetwork => {
  const campaign = (id: string, micros: number | null, status: string) => ({
    daily_budget_amount_local_micro: micros,
    entity_status: status,
    id,
  });
  const lineItem = (campaignId: string, micros: number | null, status = "ACTIVE") => ({
    ...campaign(`item_of_${campaignId}`, micros, status),
    campaign_id: campaignId,
  });
  const http = stub((url, _isWrite, live) => {
    if (/campaigns\/x_1/u.test(url)) {
      return {
        data: campaign("x_1", live.budget * 10_000, live.running ? "ACTIVE" : "PAUSED"),
      };
    }
    if (url.includes("/line_items")) {
      return {
        data: [
          lineItem("x_line_items", 20_000_000),
          lineItem("x_line_items", 10_000_000),
          lineItem("x_line_items", 40_000_000, "PAUSED"),
          lineItem("x_line_items", null),
          // Its campaign has a daily budget of its own, which caps it.
          lineItem("x_2", 30_000_000),
          lineItem("x_paused", 30_000_000),
        ],
      };
    }

    return {
      data: [
        campaign("x_1", 100_000_000, "ACTIVE"),
        campaign("x_2", 50_000_000, "ACTIVE"),
        campaign("x_line_items", null, "ACTIVE"),
        campaign("x_paused", 70_000_000, "PAUSED"),
      ],
    };
  });

  return {
    adapter: makeXAdsAdapter(http.client, {
      consumerKey: "synthetic",
      consumerSecret: "synthetic",
      enabled: true,
    }),
    budgetRef: "x_1",
    details: {},
    budgetSnapshot: String,
    externalAccountId: "18ce54",
    name: "X",
    running: [
      { dailyBudgetCents: 10_000, targetRef: "x_1" },
      { dailyBudgetCents: 5000, targetRef: "x_2" },
      { dailyBudgetCents: 3000, targetRef: "x_line_items" },
    ],
    runningSnapshot: "ACTIVE",
    targetRef: "x_1",
    takeBudget: http.takeBudget,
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
      ...network.details,
      active: true,
      budgetRef: network.budgetRef,
      dailyBudgetCents: 10_000,
    });
  });

  test("lists every daily budget that runs, a shared one once", async () => {
    const network = make();
    const running = network.adapter.fetchRunningBudgets?.(credentialsFor(network));

    expect(running === undefined ? undefined : await Effect.runPromise(running)).toEqual(
      network.running,
    );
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
    expect(Result.isFailure(outcome) ? outcome.failure.nothingWritten : undefined).toBe(true);
    expect(network.writes()).toBe(0);
  });

  test("answers the same when a change it already made is delivered again", async () => {
    const network = make();
    network.takeBudget(12_000);
    const apply = () =>
      Effect.runPromise(
        network.adapter.applyAndVerify({
          credentials: credentialsFor(network),
          currentDailyBudgetCents: 10_000,
          field: "daily_budget",
          kind: "updateBudget",
          proposedDailyBudgetCents: 12_000,
          proposedValue: "120.00 USD/day",
          targetRef: network.targetRef,
        }),
      );

    const first = await apply();
    expect(first.previousValueSnapshot).toBe(network.budgetSnapshot(10_000));
    expect(await apply()).toEqual(first);
  });

  test("a resume that ran before is rolled back to a paused campaign", async () => {
    const network = make();
    // The campaign runs already: an earlier run of the same resume started it.
    const again = await Effect.runPromise(
      network.adapter.applyAndVerify({
        credentials: credentialsFor(network),
        field: "status",
        kind: "resumeCampaign",
        proposedDailyBudgetCents: 10_000,
        proposedValue: "Active",
        targetRef: network.targetRef,
      }),
    );
    expect(again.previousValueSnapshot).toBe(network.runningSnapshot);
    const previousValueSnapshot = previousValueBeforeAnyRun(
      network.adapter.network,
      "resumeCampaign",
      again,
    );
    expect(previousValueSnapshot).not.toBe(network.runningSnapshot);
    expect(
      previousValueBeforeAnyRun(network.adapter.network, "pauseCampaign", {
        liveVerifiedValue: previousValueSnapshot,
        previousValueSnapshot,
      }),
    ).toBe(network.runningSnapshot);

    // No limit refuses it: it stops the campaign, and the adapter knows the status by that name.
    const writes = network.writes();
    await Effect.runPromise(
      network.adapter.rollbackChange({
        credentials: credentialsFor(network),
        field: "status",
        maxDailyBudgetCents: 0,
        previousValueSnapshot,
        targetRef: network.targetRef,
      }),
    );
    expect(network.writes()).toBe(writes + 1);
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

    network.takeBudget(9000);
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

test("a TikTok listing that fails leaves no partial total", async () => {
  const client = HttpClient.make((request) =>
    Effect.succeed(
      HttpClientResponse.fromWeb(
        request,
        Response.json(
          request.url.includes("/v1.3/adgroup/get/")
            ? { code: 40_001, message: "No permission" }
            : { code: 0, data: { list: [] }, message: "OK" },
        ),
      ),
    ),
  );
  const network = pretendTikTok();
  const running = makeTikTokAdsAdapter(client).fetchRunningBudgets?.(credentialsFor(network));

  expect(
    running === undefined
      ? false
      : Result.isFailure(await Effect.runPromise(Effect.result(running))),
  ).toBe(true);
});

test("X does not resume a campaign whose budget is on its line items", async () => {
  const client = HttpClient.make((request) =>
    Effect.sync(() => {
      expect(request.method).toBe("GET");

      return HttpClientResponse.fromWeb(
        request,
        Response.json({
          data: { daily_budget_amount_local_micro: 0, entity_status: "PAUSED", id: "x_1" },
        }),
      );
    }),
  );
  const outcome = await Effect.runPromise(
    makeXAdsAdapter(client, {
      consumerKey: "synthetic",
      consumerSecret: "synthetic",
      enabled: true,
    })
      .applyAndVerify({
        credentials: credentialsFor(pretendX()),
        field: "status",
        kind: "resumeCampaign",
        proposedDailyBudgetCents: 5000,
        proposedValue: "ACTIVE",
        targetRef: "x_1",
      })
      .pipe(Effect.result),
  );

  expect(Result.isFailure(outcome) ? outcome.failure.reason : "").toContain(
    "could not verify live daily budget",
  );
});
