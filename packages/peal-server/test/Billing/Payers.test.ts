import { assert, describe, it } from "@effect/vitest";
import { InternalApi } from "peal-domain-billing/InternalApi.api";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import * as Effect from "effect/Effect";
import { MemoryPayments } from "../../src/Billing/MemoryPayments.ts";
import { enrolId, payerOf } from "../../src/Billing/Payers.ts";
import { billingWorld } from "./support.ts";

// Who pays for a partner's new workspace when something counts for it
// (`payerOf`, which bills it to itself) while the partner's route bills it
// to the partner, in either order. Each caller enrols under its own id
// (`enrolId`): the second is decided, never answered the first's receipt.

const home = WorkspaceId.make("ws-partner-home-synthetic");
const customer = WorkspaceId.make("ws-partner-customer-synthetic");

const run = <A, E, R>(effect: Effect.Effect<A, E, R>) => effect.pipe(Effect.scoped, Effect.provide(billingWorld(MemoryPayments)));

/** The partner's route: the new workspace billed with whoever pays for the partner's home workspace. */
const partnerEnrols = Effect.gen(function* () {
  const billing = yield* InternalApi.Client;
  const partner = yield* payerOf(home);
  return yield* billing
    .AddWorkspace({ workspaceId: customer, customerId: partner }, { commandId: enrolId(customer, partner), consistency: "strong" })
    .pipe(
      Effect.as({ _tag: "Billed" as const }),
      Effect.catchTag("BilledElsewhere", ({ customerId }) => Effect.succeed({ _tag: "BilledElsewhere" as const, customerId })),
    );
});

describe("who pays for a partner's new workspace", () => {
  it.effect("billed to the partner first: a later count finds the partner paying", () =>
    run(
      Effect.gen(function* () {
        assert.deepStrictEqual(yield* partnerEnrols, { _tag: "Billed" });
        assert.strictEqual(yield* payerOf(customer), home);
      }),
    ),
  );

  it.effect("counted for first: the partner's enrolment is told it is billed elsewhere, never that it won", () =>
    run(
      Effect.gen(function* () {
        assert.strictEqual(yield* payerOf(customer), customer);
        assert.deepStrictEqual(yield* partnerEnrols, { _tag: "BilledElsewhere", customerId: customer });
        assert.strictEqual(yield* payerOf(customer), customer);
      }),
    ),
  );
});
