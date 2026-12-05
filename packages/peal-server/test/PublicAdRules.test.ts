import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import {
  adRulesActivate,
  adRulesCreate,
  adRulesGet,
  adRulesList,
  adRulesListActivity,
  adRulesPause,
  adRulesRemove,
  adRulesUndoActivity,
  adRulesUpdate,
  automationsBacktest,
  automationsBacktestSpec,
  automationsControls,
  automationsUpdateAdAccountControls,
  automationsUpdateControls,
} from "@peal-social/sdk";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import { AdRuleActivityId, AdRuleId } from "peal-domain-automations/AdRule/AdRule.id";
import { AdRuleStore } from "peal-domain-automations/AdRule/AdRuleStore";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { servePeal } from "../src/Http.ts";
import { pealInMemory } from "../src/PealLive.ts";
import { keyOf, openWorkspace } from "./accounts.ts";
import { eventually, ports } from "./support.ts";

const served = () => {
  const host = pealInMemory();
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, host.serving, ports([]))),
  );
};

const call = (request: HttpClientRequest.HttpClientRequest, headers?: Record<string, string>) =>
  (headers === undefined ? request : HttpClientRequest.setHeaders(request, headers)).pipe(
    HttpClient.execute,
    Effect.flatMap((response) =>
      response.status === 204
        ? Effect.succeed({ status: response.status, body: null as any })
        : Effect.map(response.json, (body) => ({ status: response.status, body: body as any })),
    ),
  );

describe("public REST API /api/v1/ads/rules & /api/v1/automations/{controls,backtest}", () => {
  it.live(
    "supports ad rule CRUD, If-Match, unified surfacing, kill-switch controls, dry-run backtest, activity undo, and SDK exports",
    () =>
      Effect.gen(function* () {
        for (const fn of [
          adRulesList,
          adRulesCreate,
          adRulesGet,
          adRulesUpdate,
          adRulesRemove,
          adRulesActivate,
          adRulesPause,
          adRulesListActivity,
          adRulesUndoActivity,
          automationsControls,
          automationsUpdateControls,
          automationsUpdateAdAccountControls,
          automationsBacktestSpec,
          automationsBacktest,
        ]) {
          assert.strictEqual(typeof fn, "function");
        }

        const workspaceId = WorkspaceId.make("ws-pub-adrules");
        const owner = yield* openWorkspace(workspaceId);
        const readOnly = yield* keyOf(owner, workspaceId, ["automations:read"]);
        const auth = yield* keyOf(owner, workspaceId, [
          "automations:read",
          "automations:manage",
          "automations:controls",
        ]);
        const headers = { ...auth, "peal-workspace": workspaceId };
        const readHeaders = { ...readOnly, "peal-workspace": workspaceId };

        // 1. Validation rejects rebudget with missing delta (422)
        const invalid = yield* call(
          HttpClientRequest.post("/api/v1/ads/rules").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              name: "Bad rebudget",
              adAccountId: "adacct-1",
              level: "campaign",
              every: "1h",
              lookback: "7d",
              action: { type: "rebudget" },
            }),
          ),
          headers,
        );
        assert.strictEqual(invalid.status, 422);

        // 2. Create draft ad rule
        const spec = {
          name: "Pause wasteful campaigns",
          adAccountId: "adacct-1",
          level: "campaign" as const,
          every: "1h" as const,
          lookback: "7d" as const,
          filter: [{ fact: "ad.cpa", operator: "gt" as const, value: 4000 }],
          action: { type: "pause" as const },
          cooldown: "24h",
          maxChangesPerDay: 5,
        };
        const created = yield* call(
          HttpClientRequest.post("/api/v1/ads/rules").pipe(HttpClientRequest.bodyJsonUnsafe(spec)),
          headers,
        );
        assert.strictEqual(created.status, 201);
        const ruleId: string = created.body.id;
        assert.strictEqual(created.body.status, "draft");
        assert.strictEqual(created.body.version, 1);

        // 3. Activate & verify surfaced in /api/v1/ads/rules and /api/v1/automations?kind=ad_rule
        const activated = yield* call(
          HttpClientRequest.post(`/api/v1/ads/rules/${ruleId}/activate`),
          headers,
        );
        assert.strictEqual(activated.status, 200);
        assert.strictEqual(activated.body.status, "active");
        assert.strictEqual(activated.body.version, 2);

        yield* eventually(
          call(HttpClientRequest.get("/api/v1/ads/rules?status=active"), readHeaders),
          (res) =>
            res.status === 200 && res.body.items.some((item: { id: string }) => item.id === ruleId),
        );

        const unified = yield* eventually(
          call(HttpClientRequest.get("/api/v1/automations?kind=ad_rule"), readHeaders),
          (res) =>
            res.status === 200 &&
            res.body.items.some(
              (item: { id: string; kind: string }) => item.id === ruleId && item.kind === "ad_rule",
            ),
        );
        assert.strictEqual(unified.status, 200);

        // 4. Optimistic concurrency via If-Match
        const patched = yield* call(
          HttpClientRequest.patch(`/api/v1/ads/rules/${ruleId}`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ ...spec, name: "Pause wasteful campaigns v3" }),
          ),
          { ...headers, "if-match": '"2"' },
        );
        assert.strictEqual(patched.status, 200);
        assert.strictEqual(patched.body.version, 3);

        const stale = yield* call(
          HttpClientRequest.patch(`/api/v1/ads/rules/${ruleId}`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ ...spec, name: "Stale" }),
          ),
          { ...headers, "if-match": '"2"' },
        );
        assert.strictEqual(stale.status, 412);

        // 5. Global & per-ad-account controls (`GET/PATCH /controls`, `PATCH /controls/ad-accounts`)
        const initialControls = yield* call(
          HttpClientRequest.get("/api/v1/automations/controls"),
          readHeaders,
        );
        assert.strictEqual(initialControls.status, 200);
        assert.strictEqual(initialControls.body.paused, false);

        const updatedControls = yield* call(
          HttpClientRequest.patch("/api/v1/automations/controls").pipe(
            HttpClientRequest.bodyJsonUnsafe({ paused: true, defaultDailyRaiseLimitPercent: 15 }),
          ),
          headers,
        );
        assert.strictEqual(updatedControls.status, 200);
        assert.strictEqual(updatedControls.body.paused, true);
        assert.strictEqual(updatedControls.body.defaultDailyRaiseLimitPercent, 15);

        const updatedAcct = yield* call(
          HttpClientRequest.patch("/api/v1/automations/controls/ad-accounts").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              adAccountId: "adacct-1",
              paused: true,
              dailyRaiseLimitPercent: 10,
              dailyRaiseLimitAmount: 2500,
            }),
          ),
          headers,
        );
        assert.strictEqual(updatedAcct.status, 200);
        assert.strictEqual(updatedAcct.body.adAccounts["adacct-1"].paused, true);
        assert.strictEqual(updatedAcct.body.adAccounts["adacct-1"].dailyRaiseLimitPercent, 10);
        assert.strictEqual(updatedAcct.body.adAccounts["adacct-1"].dailyRaiseLimitAmount, 2500);

        // 6. Ad-hoc & saved backtest over 30-90 day insights
        const adHocBt = yield* call(
          HttpClientRequest.post("/api/v1/automations/backtest").pipe(
            HttpClientRequest.bodyJsonUnsafe({ spec, days: 45 }),
          ),
          readHeaders,
        );
        assert.strictEqual(adHocBt.status, 200);
        assert.strictEqual(adHocBt.body.days, 45);
        assert.strictEqual(adHocBt.body.adAccountId, "adacct-1");

        const savedBt = yield* call(
          HttpClientRequest.post(`/api/v1/automations/${ruleId}/backtest`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ days: 60 }),
          ),
          readHeaders,
        );
        assert.strictEqual(savedBt.status, 200);
        assert.strictEqual(savedBt.body.days, 60);

        // 7. Seed an applied ad rule activity entry, list it, undo it (200), then reject double undo (409)
        const adRuleStore = yield* AdRuleStore;
        const activityId = AdRuleActivityId.make("adact-pub-1");
        yield* adRuleStore.putActivity({
          activityId,
          workspaceId,
          ruleId: AdRuleId.make(ruleId),
          adAccountId: "adacct-1",
          objectId: "camp-99",
          level: "campaign",
          action: "pause",
          status: "applied",
          previousState: { status: "active", budgetAmount: 5000 },
          appliedState: { status: "paused", budgetAmount: 5000 },
          budgetRaiseAmount: 0,
          budgetRaisePercent: 0,
          reason: null,
          executedAt: yield* DateTime.now,
          undoneAt: null,
        });

        const actList = yield* call(
          HttpClientRequest.get(`/api/v1/ads/rules/activity?ruleId=${ruleId}`),
          readHeaders,
        );
        assert.strictEqual(actList.status, 200);
        assert.strictEqual(actList.body.items.length, 1);

        const undone = yield* call(
          HttpClientRequest.post(`/api/v1/ads/rules/activity/${activityId}/undo`),
          headers,
        );
        assert.strictEqual(undone.status, 200);
        assert.strictEqual(undone.body.status, "undone");
        assert.isNotNull(undone.body.undoneAt);

        const secondUndo = yield* call(
          HttpClientRequest.post(`/api/v1/ads/rules/activity/${activityId}/undo`),
          headers,
        );
        assert.strictEqual(secondUndo.status, 409);

        // 8. Pause & Delete
        const paused = yield* call(
          HttpClientRequest.post(`/api/v1/ads/rules/${ruleId}/pause`),
          headers,
        );
        assert.strictEqual(paused.status, 200);
        assert.strictEqual(paused.body.status, "paused");

        const deleted = yield* call(
          HttpClientRequest.delete(`/api/v1/ads/rules/${ruleId}`),
          headers,
        );
        assert.strictEqual(deleted.status, 204);

        const gone = yield* call(HttpClientRequest.get(`/api/v1/ads/rules/${ruleId}`), readHeaders);
        assert.strictEqual(gone.status, 404);
      }).pipe(Effect.provide(served())),
  );
});
