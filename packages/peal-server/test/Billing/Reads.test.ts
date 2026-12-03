import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { InternalApi } from "peal-domain-billing/InternalApi.api";
import { MemberApi } from "peal-domain-billing/MemberApi.api";
import type { Terms } from "peal-domain-billing/RateCard";
import { member } from "peal-domain-shared/Actor";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { MemoryPayments } from "../../src/Billing/MemoryPayments.ts";
import { termsFromConfig } from "../../src/Billing/PricingLive.ts";
import { asMember, billingWorld, metered } from "./support.ts";

// What the billing page reads besides the standing and the usage: whether
// this server bills, and which customer pays for a workspace. Synthetic ids.

const payer = WorkspaceId.make("ws-reads-payer");
const billed = WorkspaceId.make("ws-reads-billed");
const inPerson = { _tag: "Session", secondFactor: false } as const;
const reader = (workspaceId: WorkspaceId, permissions: ReadonlyArray<string> = ["billing:read"]) =>
  member(
    workspaceId,
    permissions as Array<`${string}:${string}`>,
    "user-synthetic-reads",
    inPerson,
  );

const run = <A, E, R>(
  terms: Terms,
  actor: ReturnType<typeof reader>,
  effect: Effect.Effect<A, E, R>,
) => {
  const world = billingWorld(MemoryPayments, terms);
  return effect.pipe(
    Effect.scoped,
    Effect.provide(Layer.mergeAll(world, asMember(actor).pipe(Layer.provide(world)))),
  );
};

describe("whether this server bills", () => {
  it.effect(
    "a server with a payment provider's key answers its rate card, one without answers unmetered",
    () =>
      Effect.gen(function* () {
        const withKey = yield* termsFromConfig.pipe(
          Effect.provide(
            ConfigProvider.layer(
              ConfigProvider.fromUnknown({ STRIPE_SECRET_KEY: "sk_test_syntheticreads" }),
            ),
          ),
        );
        const without = yield* termsFromConfig.pipe(
          Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({}))),
        );
        assert.strictEqual(withKey._tag, "Metered");
        assert.strictEqual(without._tag, "Unmetered");
        const answered = yield* run(
          without,
          reader(payer),
          Effect.flatMap(MemberApi.Client, (client) => client.Prices({})),
        );
        assert.deepStrictEqual(answered, { _tag: "Unmetered" });
        const card = yield* run(
          metered,
          reader(payer, []),
          Effect.flatMap(MemberApi.Client, (client) => client.Prices({})),
        );
        assert.strictEqual(card._tag, "Metered");
      }),
  );
});

describe("which customer pays for a workspace", () => {
  it.effect(
    "its members with billing:read read the paying workspace; another workspace's members are refused",
    () =>
      run(
        metered,
        reader(billed),
        Effect.gen(function* () {
          const internal = yield* InternalApi.Client;
          yield* internal.AddWorkspace(
            { workspaceId: payer, customerId: payer },
            { consistency: "strong" },
          );
          yield* internal.AddWorkspace(
            { workspaceId: billed, customerId: payer },
            { consistency: "strong" },
          );
          const client = yield* MemberApi.Client;
          const view = yield* client.Billed.get(billed, { atLeast: [] });
          assert.deepStrictEqual(view, { customerId: payer });
          const refused = yield* client.Billed.get(payer, { atLeast: [] }).pipe(Effect.flip);
          assert.strictEqual(refused._tag, "MissingPermission");
        }),
      ),
  );
});
