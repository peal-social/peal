import { expect, test } from "bun:test";
import { AdExecutor } from "@peal/domain";
import { AdAccountId, AdChangeProposalId, WorkspaceId } from "@peal/shared/Ids";
import type { PlanTier } from "@peal/shared/Pricing";
import { RuntimeContext } from "alchemy/RuntimeContext";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import { AdAdapterRegistry, AdCredentialStore } from "../src/adapters/ads/AdAdapter.ts";
import { AdExecutorLive } from "../src/adapters/Registry.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStore, OperationalStoreMemory } from "../src/db/OperationalStore.ts";

const workspaceId = WorkspaceId.make("ws_plan");
const target = {
  adAccountId: AdAccountId.make("ad_plan"),
  field: "status",
  network: "meta" as const,
  proposalId: AdChangeProposalId.make("prop_plan"),
  targetRef: "camp_1",
  workspaceId,
};

/** The real executor on an ad network that writes down what it was told to do. */
const makeInfra = (written: string[], billingEnabled = true, liveStatus = "ACTIVE") =>
  Layer.mergeAll(
    Layer.succeed(RuntimeContext, {
      Type: "Peal.TestRuntimeContext",
      env: {},
      get: () => Effect.undefined,
      id: "ad-executor-plan-test",
      set: () => Effect.succeed(""),
    }),
    OperationalStoreMemory,
    ServerConfigTest({ billingEnabled }),
    Layer.succeed(AdCredentialStore, {
      resolve: () =>
        Effect.succeed({ accessToken: Redacted.make("synthetic"), externalAccountId: "act_1" }),
    }),
    Layer.succeed(AdAdapterRegistry, {
      get: () => ({
        applyAndVerify: () =>
          Effect.sync(() => {
            written.push("apply");

            return { liveVerifiedValue: "PAUSED", previousValueSnapshot: liveStatus };
          }),
        fetchCampaignSnapshots: () => Effect.succeed([]),
        network: "meta" as const,
        readCampaignBudget: () =>
          Effect.succeed({ active: true, budgetRef: "camp_1", dailyBudgetCents: 100 }),
        rollbackChange: () =>
          Effect.sync(() => {
            written.push("rollback");

            return { reverted: true };
          }),
      }),
    }),
  );

/** Runs an approved change and a rollback, and returns whether each reached the ad network. */
const runOnPlan = async (tier: PlanTier) => {
  const written: string[] = [];
  const outcomes = await Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* OperationalStore;
      const executor = yield* AdExecutor;
      yield* store.upsertWorkspaceBilling({
        billingEnabled: true,
        byoXAppConfigured: false,
        stripeCustomerId: null,
        stripeSubscriptionId: null,
        tier,
        workspaceId,
      });

      const applied = yield* executor
        .applyAndVerify({
          ...target,
          kind: "pauseCampaign",
          proposedDailyBudgetCents: 0,
          proposedValue: "Paused",
        })
        .pipe(Effect.result);
      const rolledBack = yield* executor
        .rollbackChange({ ...target, previousValueSnapshot: "ACTIVE" })
        .pipe(Effect.result);

      return [Result.isSuccess(applied), Result.isSuccess(rolledBack)];
    }).pipe(Effect.provide(AdExecutorLive.pipe(Layer.provideMerge(makeInfra(written))))),
  );

  return { outcomes, written };
};

test("an approved change and a rollback don't run once the plan lost ad changes", async () => {
  expect(await runOnPlan("free")).toEqual({ outcomes: [false, false], written: [] });
  expect(await runOnPlan("pro")).toEqual({
    outcomes: [true, true],
    written: ["apply", "rollback"],
  });
});

test("a pause that may have run before doesn't take its own status for the previous one", async () => {
  const pause = (rerun: { readonly mayHaveRunBefore?: true }, live: string) =>
    Effect.runPromise(
      Effect.flatMap(AdExecutor, (executor) =>
        executor.applyAndVerify({
          ...target,
          ...rerun,
          kind: "pauseCampaign",
          proposedDailyBudgetCents: 0,
          proposedValue: "Paused",
        }),
      ).pipe(Effect.provide(AdExecutorLive.pipe(Layer.provideMerge(makeInfra([], false, live))))),
    );

  expect((await pause({}, "PAUSED")).previousValueSnapshot).toBe("PAUSED");
  expect((await pause({ mayHaveRunBefore: true }, "PAUSED")).previousValueSnapshot).toBe("ACTIVE");
  expect((await pause({ mayHaveRunBefore: true }, "ACTIVE")).previousValueSnapshot).toBe("ACTIVE");
});
