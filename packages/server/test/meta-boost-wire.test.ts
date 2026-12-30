import { describe, expect, it } from "@effect/vitest";
import type { MetaBoostSpec } from "@peal/shared/Ads";
import { MetaBoostSpecJson } from "@peal/shared/Ads";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type { ApplyAdChangeInput } from "../src/adapters/ads/AdAdapter.ts";
import { makeMetaAdsAdapter } from "../src/adapters/ads/MetaAdsAdapter.ts";

const ACCOUNT = "555001";

type GraphFields = Readonly<Record<string, Schema.Json>>;

const isFields = Schema.is(Schema.Record(Schema.String, Schema.Json));

const decodeFields = Schema.decodeSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json)),
);

const fieldsOf = (request: HttpClientRequest.HttpClientRequest): GraphFields =>
  request.body._tag === "Uint8Array"
    ? decodeFields(new TextDecoder().decode(request.body.body))
    : {};

interface GraphObject {
  readonly edge: "adcreatives" | "ads" | "adsets" | "campaigns";
  fields: GraphFields;
  readonly id: string;
}

const refusal = (message: string, status = 400) => ({
  body: { error: { code: 100, message, type: "OAuthException" } },
  status,
});

const isStoryId = Schema.is(Schema.String.check(Schema.isPattern(/^\d+_\d+$/u)));

/** What Marketing API v27.0 refuses about each object of a boost, in its documented words. */
const refusalOf = (edge: GraphObject["edge"], fields: GraphFields): string | undefined => {
  const targeting = isFields(fields["targeting"]) ? fields["targeting"] : {};
  const automation = isFields(targeting["targeting_automation"])
    ? targeting["targeting_automation"]
    : {};
  const creative = isFields(fields["creative"]) ? fields["creative"] : {};
  const rules: Record<GraphObject["edge"], readonly (readonly [boolean, string])[]> = {
    adcreatives: [
      [
        fields["source_instagram_media_id"] === undefined && !isStoryId(fields["object_story_id"]),
        "object_story_id must be <page_id>_<post_id>",
      ],
      [
        fields["source_instagram_media_id"] !== undefined && fields["object_id"] === undefined,
        "object_id is required with source_instagram_media_id",
      ],
    ],
    ads: [
      [creative["creative_id"] === undefined, "creative_id is required"],
      [Object.keys(creative).length > 1, "creative must be a creative_id alone"],
    ],
    adsets: [
      [automation["advantage_audience"] === undefined, "advantage_audience flag is required"],
      [fields["bid_strategy"] === undefined, "bid_strategy is required"],
    ],
    campaigns: [
      [
        fields["daily_budget"] === undefined && fields["is_adset_budget_sharing_enabled"] !== false,
        "is_adset_budget_sharing_enabled must be specified",
      ],
      [fields["buying_type"] !== "AUCTION", "buying_type is required"],
    ],
  };

  return rules[edge].find(([broken]) => broken)?.[1];
};

const isEdge = Schema.is(Schema.Literals(["adcreatives", "ads", "adsets", "campaigns"]));

/** A Graph API that keeps what it is given, and refuses what the real one refuses. */
const makeGraph = () => {
  const objects = new Map<string, GraphObject>();
  const writes: string[] = [];
  const hooks = {
    /** Keeps the writes to a node, and answers as if they had worked. */
    ignoreUpdates: false,
    /** Creates on this edge without answering, like a request that times out. */
    loseAnswerOn: "",
    pages: [{ id: "111", instagram_business_account: { id: "9001" } }] as readonly Schema.Json[],
    refuseEdge: "",
  };
  const listed = (
    edge: GraphObject["edge"],
    { id, key }: { readonly id: string; readonly key: string },
  ) => ({
    body: {
      data: [...objects.values()].flatMap((object) =>
        object.edge === edge && object.fields[key] === id
          ? { ...object.fields, id: object.id }
          : [],
      ),
    },
    status: 200,
  });
  const create = (edge: GraphObject["edge"], fields: GraphFields) => {
    const refused = hooks.refuseEdge === edge ? "Refused" : refusalOf(edge, fields);
    if (refused !== undefined) {
      return refusal(refused);
    }

    const id = String(7000 + objects.size);
    objects.set(id, {
      edge,
      fields: { ...fields, account_id: ACCOUNT, ad_account_id: ACCOUNT },
      id,
    });

    return hooks.loseAnswerOn === edge ? refusal("Timed out", 504) : { body: { id }, status: 200 };
  };
  const nodeOf = (id: string, isWrite: boolean, fields: GraphFields) => {
    const object = objects.get(id);
    if (object === undefined) {
      return refusal(`Unsupported request: object ${id} does not exist`);
    }
    if (isWrite && !hooks.ignoreUpdates) {
      object.fields = { ...object.fields, ...fields };
    }

    return { body: isWrite ? { success: true } : { ...object.fields, id }, status: 200 };
  };
  const answer = (request: HttpClientRequest.HttpClientRequest) => {
    const { pathname } = new URL(request.url);
    const [, version, node = "", edge = ""] = pathname.split("/");
    const isWrite = request.method === "POST";
    const fields = fieldsOf(request);
    expect(version).toBe("v27.0");
    if (isWrite) {
      writes.push(edge === "" ? `update ${node}` : `create ${edge}`);
    }

    if (node === "me" && edge === "accounts") {
      return { body: { data: hooks.pages }, status: 200 };
    }
    if (isEdge(edge) && node === `act_${ACCOUNT}`) {
      return isWrite ? create(edge, fields) : listed(edge, { id: ACCOUNT, key: "ad_account_id" });
    }
    if (isEdge(edge)) {
      return listed(edge, { id: node, key: edge === "adsets" ? "campaign_id" : "adset_id" });
    }

    return nodeOf(node, isWrite, fields);
  };
  const client = HttpClient.make((request) =>
    Effect.sync(() => {
      const { body, status } = answer(request);

      return HttpClientResponse.fromWeb(request, Response.json(body, { status }));
    }),
  );
  const only = (edge: GraphObject["edge"]): GraphObject | undefined => {
    const found = [...objects.values()].filter((object) => object.edge === edge);
    expect(found).toHaveLength(1);

    return found[0];
  };

  return { client, hooks, objects, only, writes };
};

const credentials = {
  accessToken: Redacted.make("synthetic"),
  currency: "USD",
  externalAccountId: ACCOUNT,
};

const facebookBoost: MetaBoostSpec = {
  campaignName: "Launch post",
  dsaBeneficiary: "Northwind SAS",
  dsaPayor: "Northwind SAS",
  durationDays: 7,
  endTimeIso: "2099-01-12T09:00:00.000Z",
  platform: "facebook",
  platformAccountId: "111",
  platformPostId: "222",
  startTimeIso: "2099-01-05T09:00:00.000Z",
  targeting: { ageMax: 45, ageMin: 21, countries: ["FR", "US"] },
};

const instagramBoost: MetaBoostSpec = {
  ...facebookBoost,
  platform: "instagram",
  platformAccountId: "9001",
  platformPostId: "333",
};

const boostInput = (
  spec: MetaBoostSpec,
  targetRef: string,
): Effect.Effect<ApplyAdChangeInput, Schema.SchemaError> =>
  Effect.map(Schema.encodeEffect(MetaBoostSpecJson)(spec), (specJson) => ({
    credentials,
    field: "boost",
    kind: "boostOrganicPost",
    proposalId: "prop_1",
    proposedDailyBudgetCents: 5000,
    proposedValue: "Launch post",
    specJson,
    targetRef,
  }));

const update = (kind: ApplyAdChangeInput["kind"], targetRef: string, cents: number) => ({
  credentials,
  field: "status",
  kind,
  proposedDailyBudgetCents: cents,
  proposedValue: "Active",
  targetRef,
});

describe("Meta boost on the Graph API v27.0", () => {
  it.effect(
    "creates a paused campaign whose ad set and ad start with it, and removes it again",
    () => {
      const graph = makeGraph();
      const adapter = makeMetaAdsAdapter(graph.client);

      return Effect.gen(function* () {
        const input = yield* boostInput(facebookBoost, "111_222");
        const applied = yield* adapter.applyAndVerify(input);

        const campaign = graph.only("campaigns");
        const adSet = graph.only("adsets");
        const creative = graph.only("adcreatives");
        expect(campaign?.fields).toMatchObject({
          name: "Launch post [peal:prop_1]",
          objective: "OUTCOME_ENGAGEMENT",
          status: "PAUSED",
        });
        expect(adSet?.fields).toMatchObject({
          bid_strategy: "LOWEST_COST_WITHOUT_CAP",
          campaign_id: campaign?.id,
          daily_budget: 5000,
          dsa_beneficiary: "Northwind SAS",
          dsa_payor: "Northwind SAS",
          end_time: "2099-01-12T09:00:00.000Z",
          start_time: "2099-01-05T09:00:00.000Z",
          status: "ACTIVE",
          targeting: {
            age_max: 45,
            age_min: 21,
            geo_locations: { countries: ["FR", "US"] },
            targeting_automation: { advantage_audience: 0 },
          },
        });
        expect(creative?.fields["object_story_id"]).toBe("111_222");
        expect(graph.only("ads")?.fields).toMatchObject({
          adset_id: adSet?.id,
          creative: { creative_id: creative?.id },
          status: "ACTIVE",
        });
        const campaignId = campaign?.id ?? "";
        expect(applied).toEqual({
          liveVerifiedValue: `${campaignId}:PAUSED`,
          previousValueSnapshot: `delete:${campaignId}`,
        });

        // One resume starts all of it, on the budget its ad set has.
        const live = yield* adapter.readCampaignBudget({ credentials, targetRef: campaignId });
        expect(live).toEqual({
          active: false,
          budgetLevel: "adset",
          budgetRef: campaignId,
          dailyBudgetCents: 5000,
          targetName: "Launch post [peal:prop_1]",
        });
        const tooLow = yield* Effect.result(
          adapter.applyAndVerify(update("resumeCampaign", campaignId, 4999)),
        );
        expect(Result.isFailure(tooLow) ? tooLow.failure.nothingWritten : undefined).toBe(true);
        expect(campaign?.fields["status"]).toBe("PAUSED");
        const resumed = yield* adapter.applyAndVerify(update("resumeCampaign", campaignId, 5000));
        expect(resumed.liveVerifiedValue).toBe("ACTIVE");

        const rollback = {
          credentials,
          field: "boost",
          previousValueSnapshot: applied.previousValueSnapshot,
          targetRef: "111_222",
        };
        const removed = yield* adapter.rollbackChange(rollback);
        expect(removed).toEqual({
          liveVerifiedValue: "DELETED",
          reverted: true,
        });
        // A second attempt finds it gone and writes nothing.
        const writes = graph.writes.length;
        const removedAgain = yield* adapter.rollbackChange(rollback);
        expect(removedAgain.reverted).toBe(true);
        expect(graph.writes).toHaveLength(writes);
      });
    },
  );

  it.effect("shows an Instagram post through the Page its account is linked to", () => {
    const graph = makeGraph();
    const adapter = makeMetaAdsAdapter(graph.client);

    return Effect.gen(function* () {
      const input = yield* boostInput(instagramBoost, "ig:9001:333");
      yield* adapter.applyAndVerify(input);
      const fields = graph.only("adcreatives")?.fields;
      expect(fields).toMatchObject({
        instagram_user_id: "9001",
        object_id: 111,
        source_instagram_media_id: "333",
      });

      graph.hooks.pages = [];
      const writes = graph.writes.length;
      const unreachable = yield* Effect.result(adapter.applyAndVerify(input));
      expect(Result.isFailure(unreachable) ? unreachable.failure : undefined).toMatchObject({
        kind: "permission_denied",
        nothingWritten: true,
      });
      expect(graph.writes).toHaveLength(writes);
    });
  });

  for (const [targetRef, spec, reason] of [
    ["adset_boost_post_1", undefined, "names no published post"],
    ["111_999", facebookBoost, "about another post"],
    ["111_222", "{}", "can't be read"],
  ] as const) {
    it.effect(`writes nothing for ${targetRef} when its details don't hold`, () => {
      const graph = makeGraph();

      return Effect.gen(function* () {
        const { specJson = "", ...input } = yield* boostInput(facebookBoost, targetRef);
        const details = spec === undefined ? {} : { specJson: spec === "{}" ? spec : specJson };
        const outcome = yield* Effect.result(
          makeMetaAdsAdapter(graph.client).applyAndVerify({ ...input, ...details }),
        );

        expect(Result.isFailure(outcome) ? outcome.failure.reason : "").toContain(reason);
        expect(Result.isFailure(outcome) ? outcome.failure.nothingWritten : undefined).toBe(true);
        expect(graph.writes).toEqual([]);
      });
    });
  }

  it.effect("goes on with what an earlier run created instead of creating it twice", () => {
    const graph = makeGraph();
    const adapter = makeMetaAdsAdapter(graph.client);

    return Effect.gen(function* () {
      const input = yield* boostInput(facebookBoost, "111_222");
      for (const edge of ["campaigns", "adsets", "ads"]) {
        graph.hooks.loseAnswerOn = edge;
        const lost = yield* Effect.result(
          adapter.applyAndVerify({ ...input, mayHaveRunBefore: true }),
        );
        // Meta may have created it, so nobody can say that nothing was written.
        expect(Result.isFailure(lost) ? lost.failure.nothingWritten : true).toBeUndefined();
      }
      graph.hooks.loseAnswerOn = "";

      const applied = yield* adapter.applyAndVerify({ ...input, mayHaveRunBefore: true });
      expect(applied.previousValueSnapshot).toBe(`delete:${graph.only("campaigns")?.id ?? ""}`);
      graph.only("adsets");
      graph.only("ads");
    });
  });

  it.effect("leaves nothing behind when Meta refuses a part of it", () => {
    const graph = makeGraph();
    graph.hooks.refuseEdge = "adcreatives";

    return Effect.gen(function* () {
      const input = yield* boostInput(facebookBoost, "111_222");
      const outcome = yield* Effect.result(makeMetaAdsAdapter(graph.client).applyAndVerify(input));

      expect(Result.isFailure(outcome) ? outcome.failure.nothingWritten : undefined).toBe(true);
      expect(graph.only("campaigns")?.fields["status"]).toBe("DELETED");
    });
  });
});

describe("Meta campaigns with a budget on their ad sets", () => {
  const withAdSets = (...adSets: readonly GraphFields[]) => {
    const graph = makeGraph();
    const add = (id: string, edge: GraphObject["edge"], fields: GraphFields) =>
      graph.objects.set(id, { edge, fields: { ...fields, account_id: ACCOUNT }, id });
    add("1", "campaigns", { status: "PAUSED" });
    adSets.forEach((fields, index) => {
      add(String(index + 2), "adsets", { ...fields, campaign_id: "1" });
    });

    return graph;
  };

  for (const { adSets, dailyBudgetCents, name } of [
    {
      adSets: [
        { daily_budget: "2000", status: "ACTIVE" },
        { daily_budget: "3000", status: "ACTIVE" },
        { daily_budget: "9000", status: "PAUSED" },
      ],
      dailyBudgetCents: 5000,
      name: "adds up the ones that start with the campaign",
    },
    {
      adSets: [
        { daily_budget: "2000", status: "ACTIVE" },
        { lifetime_budget: "90000", status: "ACTIVE" },
      ],
      dailyBudgetCents: null,
      name: "can't tell with a lifetime budget among them",
    },
    {
      adSets: [{ daily_budget: "2000", status: "PAUSED" }],
      dailyBudgetCents: null,
      name: "can't tell when none starts with the campaign",
    },
  ]) {
    it.effect(`${name}`, () => {
      const graph = withAdSets(...adSets);
      const adapter = makeMetaAdsAdapter(graph.client);

      return Effect.gen(function* () {
        const live = yield* adapter.readCampaignBudget({ credentials, targetRef: "1" });
        expect(live.dailyBudgetCents).toBe(dailyBudgetCents);

        const resumed = yield* Effect.result(
          adapter.applyAndVerify(update("resumeCampaign", "1", 5000)),
        );
        expect(Result.isSuccess(resumed)).toBe(dailyBudgetCents !== null);
        expect(graph.writes).toHaveLength(dailyBudgetCents === null ? 0 : 1);
      });
    });
  }

  it.effect("start again after a pause only within the budget the rollback was given", () => {
    const graph = withAdSets({ daily_budget: "5000", status: "ACTIVE" });
    const adapter = makeMetaAdsAdapter(graph.client);
    const startAgain = (maxDailyBudgetCents: number) =>
      Effect.result(
        adapter.rollbackChange({
          credentials,
          field: "status",
          maxDailyBudgetCents,
          previousValueSnapshot: "ACTIVE",
          targetRef: "1",
        }),
      );

    return Effect.gen(function* () {
      const aboveTheLimit = yield* startAgain(4999);
      expect(Result.isFailure(aboveTheLimit)).toBe(true);
      expect(graph.writes).toEqual([]);
      const withinTheLimit = yield* startAgain(5000);
      expect(Result.isSuccess(withinTheLimit)).toBe(true);
      expect(graph.objects.get("1")?.fields["status"]).toBe("ACTIVE");
    });
  });

  it.effect("don't take a budget change on the campaign", () => {
    const graph = withAdSets({ daily_budget: "5000", status: "ACTIVE" });

    return Effect.gen(function* () {
      const outcome = yield* Effect.result(
        makeMetaAdsAdapter(graph.client).applyAndVerify(update("updateBudget", "1", 6000)),
      );

      expect(Result.isFailure(outcome) ? outcome.failure : undefined).toMatchObject({
        kind: "invalid_request",
        nothingWritten: true,
      });
      expect(graph.writes).toEqual([]);
    });
  });
});

describe("a Meta rollback the network didn't follow", () => {
  for (const [previousValueSnapshot, live] of [
    ["ACTIVE", "PAUSED"],
    ["4000", "5000"],
    ["delete:1", "PAUSED"],
  ] as const) {
    it.effect(`is not called done for ${previousValueSnapshot}`, () => {
      const graph = makeGraph();
      graph.objects.set("1", {
        edge: "campaigns",
        fields: { account_id: ACCOUNT, daily_budget: "5000", status: "PAUSED" },
        id: "1",
      });
      graph.hooks.ignoreUpdates = true;

      return Effect.gen(function* () {
        const outcome = yield* Effect.result(
          makeMetaAdsAdapter(graph.client).rollbackChange({
            credentials,
            field: "status",
            previousValueSnapshot,
            targetRef: "1",
          }),
        );

        const failure = Result.isFailure(outcome) ? outcome.failure : undefined;
        expect(failure?.reason).toContain(`got "${live}"`);
        expect(failure?.nothingWritten).toBeUndefined();
      });
    });
  }
});

describe("what a sync learns about Meta campaigns", () => {
  it.effect("names their status and budget, and still syncs the results without them", () => {
    const graph = makeGraph();
    const add = (id: string, edge: GraphObject["edge"], fields: GraphFields) =>
      graph.objects.set(id, { edge, fields: { ...fields, ad_account_id: ACCOUNT }, id });
    add("1", "campaigns", { daily_budget: "4000", effective_status: "ACTIVE" });
    add("2", "campaigns", { effective_status: "PAUSED" });
    add("3", "campaigns", { effective_status: "WITH_ISSUES", lifetime_budget: "90000" });
    add("4", "adsets", { campaign_id: "2", daily_budget: "2500", status: "ACTIVE" });
    let listingFails = false;
    const client = HttpClient.make((request) => {
      const { pathname } = new URL(request.url);
      const results = ["1", "2", "3"].map((id) => ({
        campaign_id: id,
        campaign_name: `Campaign ${id}`,
        spend: "1.00",
      }));
      if (pathname.endsWith("/insights")) {
        return Effect.succeed(
          HttpClientResponse.fromWeb(request, Response.json({ data: results })),
        );
      }

      return listingFails
        ? Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              Response.json({ error: { message: "No access" } }, { status: 403 }),
            ),
          )
        : graph.client.execute(request);
    });
    const sync = makeMetaAdsAdapter(client).fetchCampaignSnapshots({
      attributionWindow: "7d_click",
      conversionAction: "purchase",
      credentials,
    });

    return Effect.gen(function* () {
      const withMetadata = yield* sync;
      expect(withMetadata).toMatchObject([
        { budgetLevel: "campaign", campaignStatus: "active", dailyBudgetCents: 4000 },
        { budgetLevel: "adset", campaignStatus: "paused", dailyBudgetCents: 2500 },
        { budgetLevel: "campaign", campaignStatus: "unknown", dailyBudgetCents: null },
      ]);

      listingFails = true;
      const rows = yield* sync;
      expect(rows.map((row) => row.campaignName)).toEqual([
        "Campaign 1",
        "Campaign 2",
        "Campaign 3",
      ]);
      expect(rows[0]).not.toHaveProperty("campaignStatus");
    });
  });

  it.effect(
    "refuses to attach an active ad set to a matching ACTIVE campaign on redelivery",
    () => {
      const graph = makeGraph();
      graph.objects.set("99", {
        edge: "campaigns",
        fields: {
          account_id: ACCOUNT,
          ad_account_id: ACCOUNT,
          name: "Launch post [peal:prop_1]",
          status: "ACTIVE",
        },
        id: "99",
      });

      return Effect.gen(function* () {
        const input = yield* boostInput(facebookBoost, "111_222");
        const outcome = yield* Effect.result(
          makeMetaAdsAdapter(graph.client).applyAndVerify({
            ...input,
            mayHaveRunBefore: true,
          }),
        );

        expect(Result.isFailure(outcome) ? outcome.failure : undefined).toMatchObject({
          kind: "invalid_request",
          nothingWritten: true,
        });
        expect(graph.writes).toEqual([]);
        expect(graph.objects.get("99")?.fields["status"]).toBe("ACTIVE");
      });
    },
  );
});
