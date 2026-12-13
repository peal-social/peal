import { assert, describe, it } from "@effect/vitest";
import { RuntimeContext } from "alchemy";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { InternalApi } from "peal-domain-billing/InternalApi.api";
import { monthOf } from "peal-domain-billing/Period/Period.id";
import { Allowance } from "peal-domain-inbox/Comment/Allowance.external";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { MemoryPayments } from "../src/Billing/MemoryPayments.ts";
import { InboxAllowanceLive } from "../src/Inbox/AllowanceLive.ts";
import { billingWorld } from "./Billing/support.ts";

// The inbox's port over billing's outbound messages, against billing hosted
// in memory: a release gives back the claim it names, only if it was
// counted, whichever of the refund and the run comes first. Synthetic ids only.

const world = () => {
  const billing = billingWorld(MemoryPayments);
  return Layer.mergeAll(
    billing,
    RuntimeContext.phantom,
    InboxAllowanceLive.pipe(Layer.provide(billing)),
  );
};

let runs = 0;
const workspace = () => {
  runs += 1;
  return WorkspaceId.make(`ws-inbox-allowance-synthetic-${runs}`);
};

/** What the book of the month counts, read by one more claim of a unit. */
const usedAfterOneMore = (workspaceId: WorkspaceId) =>
  Effect.gen(function* () {
    const billing = yield* InternalApi.Client;
    const claimed = yield* billing.ClaimUsage({
      workspaceId,
      customerId: workspaceId,
      month: monthOf(DateTime.makeUnsafe(new Date())),
      meter: "outboundMessages",
      units: 1,
    });

    return claimed.reply.used;
  });

describe("the inbox's outbound messages, as billing counts them", () => {
  it.live("a release of a claim never made gives back nothing, not another reply's unit", () =>
    Effect.gen(function* () {
      const workspaceId = workspace();
      const allowance = yield* Allowance;
      const at = DateTime.makeUnsafe(new Date());
      yield* allowance.claim({ claimId: "reply:counted", workspaceId, at });
      yield* allowance.release({ claimId: "reply:never-claimed", workspaceId, at });
      const used = yield* usedAfterOneMore(workspaceId);
      assert.strictEqual(used, 2);
    }).pipe(Effect.scoped, Effect.provide(world())),
  );

  it.live("a release gives back a counted claim, though its run never came back to it", () =>
    Effect.gen(function* () {
      const workspaceId = workspace();
      const allowance = yield* Allowance;
      const at = DateTime.makeUnsafe(new Date());
      yield* allowance.claim({ claimId: "reply:stranded", workspaceId, at });
      yield* allowance.release({ claimId: "reply:stranded", workspaceId, at });
      const used = yield* usedAfterOneMore(workspaceId);
      assert.strictEqual(used, 1);
    }).pipe(Effect.scoped, Effect.provide(world())),
  );

  it.live("released before its run claims, the run's late claim and release count nothing", () =>
    Effect.gen(function* () {
      const workspaceId = workspace();
      const allowance = yield* Allowance;
      const at = DateTime.makeUnsafe(new Date());
      // The refund of a reply handed over while billing was slow, then its run.
      yield* allowance.release({ claimId: "reply:slow", workspaceId, at });
      yield* allowance.claim({ claimId: "reply:slow", workspaceId, at });
      yield* allowance.release({ claimId: "reply:slow", workspaceId, at });
      const used = yield* usedAfterOneMore(workspaceId);
      assert.strictEqual(used, 1);
    }).pipe(Effect.scoped, Effect.provide(world())),
  );
});
