import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { InternalApi } from "peal-domain-billing/InternalApi.api";
import { Payments } from "peal-domain-billing/Payments.external";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { eraseWorkspace } from "../../src/Billing/Erasure.ts";
import { billingWorld, eventually } from "./support.ts";

// Billing's step of a workspace's erasure: what the payment provider might
// still bill ends there, once however often the step runs. Synthetic ids
// only; the provider is a recorder in memory.

const ws = WorkspaceId.make("ws-erased-synthetic");

describe("billing's step of a workspace's erasure", () => {
  it.live(
    "ends each subscription the provider might still bill, once, and closes the customer",
    () => {
      const ended: Array<string> = [];
      const recording = Payments.toLayer(
        Effect.succeed({
          reportUsage: () => Effect.succeed({}),
          reportAccountDays: () => Effect.succeed({}),
          endSubscription: ({ subscriptionId, idempotencyKey }) =>
            Effect.sync(() => void ended.push(`${subscriptionId}/${idempotencyKey}`)).pipe(
              Effect.as({}),
            ),
        }),
      );
      return Effect.gen(function* () {
        const billing = yield* InternalApi.Client;
        yield* billing.AddWorkspace(
          { workspaceId: ws, customerId: ws },
          { commandId: `enrol:${ws}`, consistency: "strong" },
        );
        const at = DateTime.makeUnsafe("2026-11-01T00:00:00Z");
        for (const [subscriptionId, status] of [
          ["sub_synthetic_live", "active"],
          ["sub_synthetic_gone", "canceled"],
        ] as const) {
          yield* billing.RecordSubscription(
            {
              customerId: ws,
              subscriptionId,
              plan: "payAsYouGo",
              status,
              occurredAt: at,
              providerCustomerId: "cus_synthetic_1",
              startedAt: at,
            },
            { commandId: `stripe:${subscriptionId}`, consistency: "strong" },
          );
        }
        yield* eraseWorkspace(ws);
        yield* eraseWorkspace(ws);
        const seen = yield* eventually(
          Effect.sync(() => [...ended]),
          (each) => each.length > 0,
        );
        assert.deepStrictEqual(seen, ["sub_synthetic_live/close-sub_synthetic_live"]);
        const payer = yield* billing.Payer.get(ws, { atLeast: [] });
        assert.strictEqual(payer?.customerId, ws);
      }).pipe(Effect.scoped, Effect.provide(billingWorld(recording)));
    },
  );

  it.effect("a workspace billing never knew closes nothing", () =>
    eraseWorkspace(WorkspaceId.make("ws-never-billed-synthetic")).pipe(
      Effect.provide(
        billingWorld(
          Payments.toLayer(
            Effect.succeed({
              reportUsage: () => Effect.succeed({}),
              reportAccountDays: () => Effect.succeed({}),
              endSubscription: () => Effect.die(new Error("nothing to end")),
            }),
          ),
        ),
      ),
    ),
  );
});
