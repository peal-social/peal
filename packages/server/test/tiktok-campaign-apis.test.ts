import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type { ApplyAdChangeInput } from "../src/adapters/ads/AdAdapter.ts";
import { makeTikTokAdsAdapter } from "../src/adapters/ads/TikTokAdsAdapter.ts";

const ADVERTISER = "700";

const credentials = {
  accessToken: Redacted.make("synthetic"),
  currency: "USD",
  externalAccountId: ADVERTISER,
};

const CampaignFilter = Schema.fromJsonString(
  Schema.Struct({ campaign_ids: Schema.Array(Schema.String) }),
);

const CampaignWrite = Schema.fromJsonString(
  Schema.Struct({
    advertiser_id: Schema.String,
    budget: Schema.optionalKey(Schema.Finite),
    campaign_id: Schema.optionalKey(Schema.String),
    campaign_ids: Schema.optionalKey(Schema.Array(Schema.String)),
    operation_status: Schema.optionalKey(Schema.String),
  }),
);

interface Campaign {
  budget: number;
  budget_mode: string;
  campaign_id: string;
  campaign_name: string;
  operation_status: string;
}

const bodyOf = (request: HttpClientRequest.HttpClientRequest): string =>
  request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "";

/** TikTok's Marketing API v1.3, where each family of campaigns only answers on its own endpoints. */
const makeTikTok = ({ family, ...campaign }: Campaign & { family: "smartPlus" | "standard" }) => {
  const calls: string[] = [];
  const hooks = { ignoreWrites: false, refuseSmartPlusIds: false, writeCode: 0 };
  const belongsTo = (path: string) =>
    path.startsWith("/smart_plus/") === (family === "smartPlus") &&
    campaign.operation_status !== "DELETE";

  const list = (params: URLSearchParams, path: string) => {
    expect(params.get("advertiser_id")).toBe(ADVERTISER);
    const { campaign_ids: ids } = Schema.decodeUnknownSync(CampaignFilter)(params.get("filtering"));
    if (path.startsWith("/smart_plus/") && hooks.refuseSmartPlusIds) {
      return { code: 40_002, message: "campaign_ids: not a Smart+ campaign" };
    }

    return {
      code: 0,
      data: { list: belongsTo(path) && ids.includes(campaign.campaign_id) ? [campaign] : [] },
    };
  };

  const write = (request: HttpClientRequest.HttpClientRequest, path: string) => {
    const change = Schema.decodeSync(CampaignWrite)(bodyOf(request));
    expect(change.advertiser_id).toBe(ADVERTISER);
    if (hooks.writeCode !== 0) {
      return { code: hooks.writeCode, message: "Refused" };
    }
    const ids = change.campaign_ids ?? [change.campaign_id];
    if (!belongsTo(path) || !ids.includes(campaign.campaign_id)) {
      return { code: 40_002, message: "The campaign does not exist" };
    }
    if (!hooks.ignoreWrites) {
      campaign.budget = change.budget ?? campaign.budget;
      campaign.operation_status = change.operation_status ?? campaign.operation_status;
    }

    return { code: 0, data: {} };
  };

  const client = HttpClient.make((request, { pathname, searchParams }) =>
    Effect.sync(() => {
      const path = pathname.replace("/open_api/v1.3", "");
      calls.push(`${request.method} ${path}`);
      expect(request.headers["access-token"]).toBe("synthetic");

      return HttpClientResponse.fromWeb(
        request,
        Response.json(path.endsWith("/get/") ? list(searchParams, path) : write(request, path)),
      );
    }),
  );

  return {
    adapter: makeTikTokAdsAdapter(client),
    calls,
    campaign,
    hooks,
    writes: () => calls.filter((call) => call.startsWith("POST")),
  };
};

const running = (family: "smartPlus" | "standard") =>
  makeTikTok({
    budget: 50,
    budget_mode: "BUDGET_MODE_DAY",
    campaign_id: "1801",
    campaign_name: "Winter launch",
    family,
    operation_status: "ENABLE",
  });

const change = (kind: ApplyAdChangeInput["kind"], proposedDailyBudgetCents: number) => ({
  credentials,
  field: "campaign",
  kind,
  proposedDailyBudgetCents,
  proposedValue: "Synthetic",
  targetRef: "1801",
});

const undo = (previousValueSnapshot: string) => ({
  credentials,
  field: "campaign",
  previousValueSnapshot,
  targetRef: "1801",
});

describe.each([
  ["smartPlus", "/smart_plus/campaign"],
  ["standard", "/campaign"],
] as const)("a %s TikTok campaign", (family, path) => {
  it.effect("is read, changed and rolled back on its own endpoints", () => {
    const tiktok = running(family);
    // TikTok may refuse a standard campaign's id on the Smart+ listing instead of listing nothing.
    tiktok.hooks.refuseSmartPlusIds = family === "standard";

    return Effect.gen(function* () {
      const live = yield* tiktok.adapter.readCampaignBudget({ credentials, targetRef: "1801" });
      expect(live).toEqual({
        active: true,
        budgetLevel: "campaign",
        budgetRef: "1801",
        dailyBudgetCents: 5000,
        targetName: "Winter launch",
      });

      const raised = yield* tiktok.adapter.applyAndVerify(change("updateBudget", 7500));
      expect(raised).toEqual({ liveVerifiedValue: "7500", previousValueSnapshot: "5000" });
      expect(tiktok.campaign.budget).toBe(75);
      const lowered = yield* tiktok.adapter.rollbackChange(undo("5000"));
      expect(lowered).toEqual({
        liveVerifiedValue: "5000",
        reverted: true,
      });
      expect(tiktok.campaign.budget).toBe(50);

      const paused = yield* tiktok.adapter.applyAndVerify(change("pauseCampaign", 0));
      expect(paused).toEqual({ liveVerifiedValue: "DISABLE", previousValueSnapshot: "ENABLE" });
      const started = yield* tiktok.adapter.rollbackChange(undo("ENABLE"));
      expect(started.liveVerifiedValue).toBe("ENABLE");
      const removed = yield* tiktok.adapter.rollbackChange(undo("delete:1801"));
      expect(removed.reverted).toBe(true);
      expect(tiktok.campaign.operation_status).toBe("DELETE");

      expect(tiktok.writes()).toEqual([
        `POST ${path}/update/`,
        `POST ${path}/update/`,
        `POST ${path}/status/update/`,
        `POST ${path}/status/update/`,
        `POST ${path}/status/update/`,
      ]);
    });
  });

  it.effect("is not resumed on a budget above the approved one, or none a day", () => {
    const tiktok = running(family);
    tiktok.campaign.operation_status = "DISABLE";

    return Effect.gen(function* () {
      const above = yield* Effect.result(
        tiktok.adapter.applyAndVerify(change("resumeCampaign", 4999)),
      );
      tiktok.campaign.budget_mode = "BUDGET_MODE_INFINITE";
      const unlimited = yield* Effect.result(
        tiktok.adapter.applyAndVerify(change("resumeCampaign", 9000)),
      );

      expect([Result.isFailure(above), Result.isFailure(unlimited)]).toEqual([true, true]);
      expect(tiktok.writes()).toEqual([]);
      const unlimitedCampaign = yield* tiktok.adapter.readCampaignBudget({
        credentials,
        targetRef: "1801",
      });
      expect(unlimitedCampaign.budgetLevel).toBe("adset");
    });
  });

  for (const previousValueSnapshot of ["ENABLE", "4000", "delete:1801"]) {
    it.effect(
      `doesn't call a rollback to ${previousValueSnapshot} done when TikTok kept the campaign as it was`,
      () => {
        const tiktok = running(family);
        tiktok.campaign.operation_status = "DISABLE";
        tiktok.hooks.ignoreWrites = true;

        return Effect.gen(function* () {
          const outcome = yield* Effect.result(
            tiktok.adapter.rollbackChange(undo(previousValueSnapshot)),
          );

          const failure = Result.isFailure(outcome) ? outcome.failure : undefined;
          expect(failure?.reason).toContain("Post-rollback live verification mismatch");
          expect(failure?.nothingWritten).toBeUndefined();
        });
      },
    );
  }

  it.effect("tells a refused write from one that TikTok failed on", () => {
    const tiktok = running(family);

    return Effect.gen(function* () {
      const nothingWrittenOn = (code: number) => {
        tiktok.hooks.writeCode = code;

        return Effect.map(
          Effect.result(tiktok.adapter.applyAndVerify(change("pauseCampaign", 0))),
          (outcome) => (Result.isFailure(outcome) ? outcome.failure.nothingWritten : "Applied"),
        );
      };

      const afterRefusal = yield* nothingWrittenOn(40_001);
      expect(afterRefusal).toBe(true);
      const afterServerError = yield* nothingWrittenOn(50_001);
      expect(afterServerError).toBeUndefined();
    });
  });

  it.effect("refuses budget updates and rollbacks on a lifetime-budget campaign", () => {
    const tiktok = running(family);
    tiktok.campaign.budget_mode = "BUDGET_MODE_TOTAL";

    return Effect.gen(function* () {
      const updated = yield* Effect.result(
        tiktok.adapter.applyAndVerify(change("updateBudget", 7500)),
      );
      const rolledBack = yield* Effect.result(tiktok.adapter.rollbackChange(undo("5000")));

      expect(Result.isFailure(updated) ? updated.failure : undefined).toMatchObject({
        kind: "invalid_request",
        nothingWritten: true,
      });
      expect(Result.isFailure(rolledBack) ? rolledBack.failure : undefined).toMatchObject({
        kind: "invalid_request",
        nothingWritten: true,
      });
      expect(tiktok.writes()).toEqual([]);
    });
  });
});
