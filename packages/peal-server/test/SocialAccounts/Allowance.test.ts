import { assert, describe, it } from "@effect/vitest";
import { RuntimeContext } from "alchemy";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import {
  Allowance,
  LimitReached,
  reservationOf,
} from "peal-domain-social-accounts/Allowance.external";
import { MemoryPayments } from "../../src/Billing/MemoryPayments.ts";
import { SocialAccountsAllowanceLive } from "../../src/SocialAccounts/AllowanceLive.ts";
import { billingWorld } from "../Billing/support.ts";

// SocialAccountsAllowanceLive against billing hosted in memory: reserving the
// same account's place again after it was released replays the ReservePlace
// receipt instead of re-reserving a place on Customer, while a rejected reserve
// stores no receipt so a retry succeeds once room opens up. Synthetic ids only.

const world = () => {
  const billing = billingWorld(MemoryPayments);
  return Layer.mergeAll(
    billing,
    RuntimeContext.phantom,
    SocialAccountsAllowanceLive.pipe(Layer.provide(billing)),
  );
};

let runs = 0;
const workspace = () => {
  runs += 1;
  return WorkspaceId.make(`ws-social-allowance-synthetic-${runs}`);
};

describe("social accounts allowance over billing", () => {
  it.live(
    "calling reserve again for a released account reservation does not re-reserve a billing place",
    () =>
      Effect.gen(function* () {
        const workspaceId = workspace();
        const allowance = yield* Allowance;
        const first = reservationOf("acc-1");

        // Free tier holds 2 social accounts: reserve acc-1, then disconnect & release it.
        yield* allowance.reserve({ reservation: first, workspaceId, platform: "mastodon" });
        yield* allowance.release({ reservation: first, workspaceId });

        // Redelivered reserve for acc-1 replays its commandId receipt without re-adding a place.
        yield* allowance.reserve({ reservation: first, workspaceId, platform: "mastodon" });

        // Both free-tier slots remain available for two fresh accounts.
        yield* allowance.reserve({
          reservation: reservationOf("acc-2"),
          workspaceId,
          platform: "mastodon",
        });
        yield* allowance.reserve({
          reservation: reservationOf("acc-3"),
          workspaceId,
          platform: "mastodon",
        });

        // A third active account still hits the free-tier limit of 2.
        const refused = yield* allowance
          .reserve({
            reservation: reservationOf("acc-4"),
            workspaceId,
            platform: "mastodon",
          })
          .pipe(Effect.flip);
        assert.deepStrictEqual(refused, LimitReached.make({ limit: 2 }));
      }).pipe(Effect.scoped, Effect.provide(world())),
  );

  it.live("a rejected reserve stores no receipt so retrying once room opens succeeds", () =>
    Effect.gen(function* () {
      const workspaceId = workspace();
      const allowance = yield* Allowance;

      yield* allowance.reserve({
        reservation: reservationOf("acc-a"),
        workspaceId,
        platform: "mastodon",
      });
      yield* allowance.reserve({
        reservation: reservationOf("acc-b"),
        workspaceId,
        platform: "mastodon",
      });

      const refused = yield* allowance
        .reserve({
          reservation: reservationOf("acc-c"),
          workspaceId,
          platform: "mastodon",
        })
        .pipe(Effect.flip);
      assert.deepStrictEqual(refused, LimitReached.make({ limit: 2 }));

      // Release one slot, then retry the same reservation: succeeds.
      yield* allowance.release({ reservation: reservationOf("acc-a"), workspaceId });
      yield* allowance.reserve({
        reservation: reservationOf("acc-c"),
        workspaceId,
        platform: "mastodon",
      });
    }).pipe(Effect.scoped, Effect.provide(world())),
  );
});
