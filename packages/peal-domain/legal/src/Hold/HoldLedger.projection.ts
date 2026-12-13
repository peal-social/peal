import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { UserId } from "peal-domain-shared/User.id";
import { Hold } from "./Hold.aggregate.ts";
import { HoldIndex } from "./HoldIndex.ts";
import { Identity } from "./Identification.ts";
import { HoldPlaced } from "./PlaceHold.command.ts";

/** Every hold, by email address, in the index outside the model. */
export class HoldLedger extends Domain.Projection(
  "HoldLedger",
  { from: [Hold], key: Hold, on: [HoldPlaced] },
  {
    description:
      "Every closed account's hold, by email address, for an authority's request that names one.",
  },
) {}

/**
 * Opens each hold's identity to keep its email address in the index, and
 * deletes the row when the hold is removed: `DropHold` reaches this
 * projection, so it needs the `rewrite` handler. An identity that no longer
 * opens writes no row.
 */
export const HoldLedgerLive = HoldLedger.toLayer(
  Effect.gen(function* () {
    const index = yield* HoldIndex;
    const vault = yield* Domain.Vault;

    return {
      write: Effect.fn(function* (batch) {
        for (const { key, event } of batch) {
          const identity = yield* vault.open(Identity, event.identity).pipe(Effect.orDie);
          if (Option.isNone(identity)) continue;
          yield* index.put({
            userId: UserId.make(key.id),
            email: identity.value.email,
            closedAt: event.closedAt,
          });
        }
      }),
      rewrite: Effect.fn(function* (batch) {
        for (const { key, after } of batch)
          if (after === undefined) yield* index.remove(UserId.make(key.id));
      }),
    };
  }),
);
